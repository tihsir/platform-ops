import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue, JobsOptions } from 'bull';
import { PROVISIONING_QUEUE, DRIFT_CHECK_QUEUE } from './queue.module';
import { JobType } from '@prisma/client';

export interface ProvisioningJobData {
    jobId: string;
    serviceId: string;
    serviceName: string;
    type: JobType;
    configVersion: number;
    configChecksum: string;
}

export interface DriftCheckJobData {
    serviceId: string;
    serviceName: string;
}

@Injectable()
export class QueueProducerService {
    private readonly logger = new Logger(QueueProducerService.name);

    constructor(
        @InjectQueue(PROVISIONING_QUEUE)
        private readonly provisioningQueue: Queue<ProvisioningJobData>,
        @InjectQueue(DRIFT_CHECK_QUEUE)
        private readonly driftCheckQueue: Queue<DriftCheckJobData>,
    ) { }

    async enqueueProvisioningJob(data: ProvisioningJobData): Promise<void> {
        const jobId = `provision:service:${data.serviceId}`;

        const existingJob = await this.provisioningQueue.getJob(jobId);
        if (existingJob) {
            const state = await existingJob.getState();
            if (state === 'active' || state === 'waiting' || state === 'delayed') {
                this.logger.warn(
                    `Duplicate provisioning job rejected for service: ${data.serviceId} (existing state: ${state})`,
                );
                return;
            }
        }

        const opts: JobsOptions = {
            jobId,
            removeOnComplete: true,
            removeOnFail: false,
        };

        await this.provisioningQueue.add('provision', data, opts);
        this.logger.log(
            `Provisioning job enqueued: ${data.jobId} for service ${data.serviceId}`,
        );
    }

    async enqueueDriftCheck(data: DriftCheckJobData): Promise<void> {
        const jobId = `drift:service:${data.serviceId}`;

        const existingJob = await this.driftCheckQueue.getJob(jobId);
        if (existingJob) {
            const state = await existingJob.getState();
            if (state === 'active' || state === 'waiting') {
                this.logger.debug(
                    `Drift check already queued for service: ${data.serviceId}`,
                );
                return;
            }
        }

        await this.driftCheckQueue.add('drift-check', data, {
            jobId,
            removeOnComplete: true,
        });

        this.logger.log(
            `Drift check enqueued for service: ${data.serviceId}`,
        );
    }

    async enqueueBulkDriftChecks(
        services: { serviceId: string; serviceName: string }[],
    ): Promise<number> {
        let enqueued = 0;
        for (const svc of services) {
            await this.enqueueDriftCheck({
                serviceId: svc.serviceId,
                serviceName: svc.serviceName,
            });
            enqueued++;
        }
        this.logger.log(`Bulk drift check: ${enqueued} services enqueued`);
        return enqueued;
    }
}
