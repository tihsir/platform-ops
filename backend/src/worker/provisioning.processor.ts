import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PROVISIONING_QUEUE } from '../queue/queue.module';
import { ProvisioningJobData } from '../queue/queue-producer.service';
import { TerraformExecutorService } from './terraform-executor.service';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from '../services/services.service';
import { JobStatus, ServiceStatus, JobType } from '@prisma/client';

const MAX_APPLY_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 2000;

@Processor(PROVISIONING_QUEUE)
export class ProvisioningProcessor {
    private readonly logger = new Logger(ProvisioningProcessor.name);

    constructor(
        private readonly terraformExecutor: TerraformExecutorService,
        private readonly prisma: PrismaService,
        private readonly servicesService: ServicesService,
    ) { }

    @Process({ name: 'provision', concurrency: 3 })
    async handleProvision(job: Job<ProvisioningJobData>): Promise<void> {
        const { jobId, serviceId, serviceName, type, configVersion, configChecksum } =
            job.data;

        this.logger.log(
            `Processing provisioning job: ${jobId} (type=${type}) for service: ${serviceId}`,
        );

        const lockAcquired = await this.servicesService.acquireProvisioningLock(serviceId);
        if (!lockAcquired) {
            this.logger.warn(
                `Could not acquire provisioning lock for service: ${serviceId}, skipping`,
            );
            return;
        }

        try {
            await this.prisma.provisioningJob.update({
                where: { id: jobId },
                data: { status: JobStatus.RUNNING, startedAt: new Date() },
            });

            const provJob = await this.prisma.provisioningJob.findUniqueOrThrow({
                where: { id: jobId },
            });

            const hclContent = this.generateHclForService(job.data);

            let result;

            switch (type) {
                case JobType.PLAN:
                    result = await this.terraformExecutor.executePlan(
                        serviceId,
                        hclContent,
                        provJob.logGroupName!,
                        provJob.logStreamName!,
                        configVersion,
                    );
                    break;

                case JobType.APPLY:
                    result = await this.executeWithRetry(
                        serviceId,
                        hclContent,
                        provJob.logGroupName!,
                        provJob.logStreamName!,
                        jobId,
                    );
                    break;

                case JobType.DESTROY:
                    result = await this.terraformExecutor.executeDestroy(
                        serviceId,
                        hclContent,
                        provJob.logGroupName!,
                        provJob.logStreamName!,
                    );
                    break;

                default:
                    throw new Error(`Unknown job type: ${type}`);
            }

            const finalJobStatus =
                result.exitCode === 0 ? JobStatus.SUCCESS : JobStatus.FAILED;

            const finalServiceStatus = this.determineServiceStatus(
                type,
                result.exitCode,
            );

            await this.prisma.provisioningJob.update({
                where: { id: jobId },
                data: {
                    status: finalJobStatus,
                    planHash: result.planHash,
                    errorMessage: result.error,
                    completedAt: new Date(),
                },
            });

            await this.servicesService.releaseProvisioningLock(serviceId, finalServiceStatus);

            this.logger.log(
                `Provisioning job ${jobId} completed: status=${finalJobStatus}, serviceStatus=${finalServiceStatus}`,
            );
        } catch (err) {
            this.logger.error(
                `Provisioning job ${jobId} failed with exception`,
                err instanceof Error ? err.stack : String(err),
            );

            await this.prisma.provisioningJob.update({
                where: { id: jobId },
                data: {
                    status: JobStatus.FAILED,
                    errorMessage: err instanceof Error ? err.message : String(err),
                    completedAt: new Date(),
                },
            });

            await this.servicesService.releaseProvisioningLock(
                serviceId,
                ServiceStatus.FAILED,
            );
        }
    }

    private async executeWithRetry(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
        jobId: string,
    ) {
        let lastResult;

        for (let attempt = 1; attempt <= MAX_APPLY_RETRIES + 1; attempt++) {
            this.logger.log(
                `Terraform apply attempt ${attempt}/${MAX_APPLY_RETRIES + 1} for service: ${serviceId}`,
            );

            await this.prisma.provisioningJob.update({
                where: { id: jobId },
                data: { attemptNumber: attempt },
            });

            lastResult = await this.terraformExecutor.executeApply(
                serviceId,
                hclContent,
                logGroupName,
                logStreamName,
            );

            if (lastResult.exitCode === 0) {
                return lastResult;
            }

            if (attempt <= MAX_APPLY_RETRIES) {
                const delayMs = RETRY_BASE_DELAY_MS * Math.pow(4, attempt - 1);
                this.logger.warn(
                    `Terraform apply failed (attempt ${attempt}), retrying in ${delayMs}ms...`,
                );
                await this.sleep(delayMs);
            }
        }

        return lastResult!;
    }

    private determineServiceStatus(
        type: JobType,
        exitCode: number,
    ): ServiceStatus {
        if (exitCode === 0) {
            return type === JobType.DESTROY
                ? ServiceStatus.PENDING
                : ServiceStatus.ACTIVE;
        }

        if (type === JobType.APPLY) {
            return ServiceStatus.DEGRADED;
        }

        return ServiceStatus.FAILED;
    }

    private generateHclForService(data: ProvisioningJobData): string {
        const { serviceName, configChecksum } = data;
        const prefix = `platformops-${serviceName}`;

        const requiredTags = {
            platformops: 'true',
            service_id: data.serviceId,
            env: 'production',
            owner: 'platformops',
            managed_by: 'terraform',
            config_checksum: configChecksum,
        };

        const tagsHcl = Object.entries(requiredTags)
            .map(([k, v]) => `    ${k} = "${v}"`)
            .join('\n');

        let hcl = `
terraform {
  backend "s3" {}

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  default_tags {
    tags = {
${tagsHcl}
    }
  }
}

locals {
  name_prefix = "${prefix}"
  common_tags = {
${tagsHcl}
  }
}

module "ecs" {
  source = "./modules/ecs"

  name_prefix     = local.name_prefix
  tags            = local.common_tags
}
`;

        return hcl;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}
