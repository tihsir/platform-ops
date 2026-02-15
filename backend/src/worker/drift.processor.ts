import { Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DRIFT_CHECK_QUEUE } from '../queue/queue.module';
import { DriftCheckJobData, QueueProducerService } from '../queue/queue-producer.service';
import { TerraformExecutorService } from './terraform-executor.service';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from '../services/services.service';
import { ServiceStatus, AuditAction } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
    CloudWatchClient,
    PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';

@Injectable()
@Processor(DRIFT_CHECK_QUEUE)
export class DriftProcessor {
    private readonly logger = new Logger(DriftProcessor.name);
    private readonly cwClient: CloudWatchClient;
    private readonly logGroupPrefix: string;

    constructor(
        private readonly terraformExecutor: TerraformExecutorService,
        private readonly prisma: PrismaService,
        private readonly servicesService: ServicesService,
        private readonly queueProducer: QueueProducerService,
        private readonly configService: ConfigService,
    ) {
        this.cwClient = new CloudWatchClient({
            region: this.configService.get<string>('aws.region', 'us-east-1'),
        });
        this.logGroupPrefix = this.configService.get<string>(
            'aws.cwLogGroupPrefix',
            '/platformops',
        );
    }

    @Cron(CronExpression.EVERY_6_HOURS)
    async scheduleAllDriftChecks(): Promise<void> {
        this.logger.log('Scheduling drift checks for all ACTIVE services...');

        const activeServices = await this.prisma.service.findMany({
            where: { status: ServiceStatus.ACTIVE },
            select: { id: true, name: true },
        });

        if (activeServices.length === 0) {
            this.logger.log('No active services found for drift checking');
            return;
        }

        const enqueued = await this.queueProducer.enqueueBulkDriftChecks(
            activeServices.map((s) => ({ serviceId: s.id, serviceName: s.name })),
        );

        this.logger.log(`Drift checks scheduled: ${enqueued} services`);
    }

    @Process({ name: 'drift-check', concurrency: 2 })
    async handleDriftCheck(job: Job<DriftCheckJobData>): Promise<void> {
        const { serviceId, serviceName } = job.data;

        this.logger.log(`Running drift check for service: ${serviceId} (${serviceName})`);

        const service = await this.prisma.service.findUnique({
            where: { id: serviceId },
        });

        if (!service || service.status !== ServiceStatus.ACTIVE) {
            this.logger.log(
                `Service ${serviceId} is not ACTIVE, skipping drift check`,
            );
            return;
        }

        const logGroupName = `${this.logGroupPrefix}/services/${serviceName}`;
        const logStreamName = `drift-checks/${Date.now()}`;

        const hclContent = `
terraform {
  backend "s3" {}
  required_providers {
    aws = { source = "hashicorp/aws"; version = "~> 5.0" }
  }
}
provider "aws" {}
`;

        try {
            const result = await this.terraformExecutor.executeDriftCheck(
                serviceId,
                hclContent,
                logGroupName,
                logStreamName,
            );

            await this.servicesService.updateDriftCheckTimestamp(serviceId);

            if (result.hasDrift) {
                this.logger.warn(`DRIFT DETECTED for service: ${serviceId}`);

                await this.prisma.service.update({
                    where: { id: serviceId },
                    data: { status: ServiceStatus.DRIFTED },
                });

                await this.emitDriftMetric(serviceId);

                await this.prisma.auditLog.create({
                    data: {
                        userId: 'system',
                        action: AuditAction.DRIFT_CHECK,
                        serviceId,
                        configDiff: { driftDetected: true, exitCode: result.exitCode },
                    },
                });
            } else {
                this.logger.log(`No drift detected for service: ${serviceId}`);

                await this.prisma.auditLog.create({
                    data: {
                        userId: 'system',
                        action: AuditAction.DRIFT_CHECK,
                        serviceId,
                        configDiff: { driftDetected: false },
                    },
                });
            }
        } catch (err) {
            this.logger.error(
                `Drift check failed for service: ${serviceId}`,
                err instanceof Error ? err.stack : String(err),
            );
        }
    }

    private async emitDriftMetric(serviceId: string): Promise<void> {
        try {
            await this.cwClient.send(
                new PutMetricDataCommand({
                    Namespace: 'PlatformOps',
                    MetricData: [
                        {
                            MetricName: 'DriftDetected',
                            Dimensions: [{ Name: 'ServiceId', Value: serviceId }],
                            Value: 1,
                            Unit: 'Count',
                            Timestamp: new Date(),
                        },
                    ],
                }),
            );
            this.logger.log(`Drift metric emitted for service: ${serviceId}`);
        } catch (err) {
            this.logger.error('Failed to emit drift metric to CloudWatch', err);
        }
    }
}
