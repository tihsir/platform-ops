import {
    Injectable,
    ConflictException,
    NotFoundException,
    Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from '../services/services.service';
import { ProvisioningJob, JobType, JobStatus, ServiceStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { v4 as uuidv4 } from 'uuid';

export interface JobLogReference {
    logGroupName: string;
    logStreamName: string;
}

@Injectable()
export class ProvisioningService {
    private readonly logger = new Logger(ProvisioningService.name);
    private readonly logGroupPrefix: string;

    constructor(
        private readonly prisma: PrismaService,
        private readonly servicesService: ServicesService,
        private readonly configService: ConfigService,
    ) {
        this.logGroupPrefix = this.configService.get<string>(
            'aws.cwLogGroupPrefix',
            '/platformops',
        );
    }

    async createJob(
        serviceId: string,
        type: JobType,
    ): Promise<ProvisioningJob> {
        const service = await this.servicesService.findOne(serviceId);

        if (service.provisioningLock) {
            throw new ConflictException(
                `Service '${serviceId}' is currently locked for provisioning. ` +
                `Wait for the current job to complete before starting a new one.`,
            );
        }

        const activeJob = await this.prisma.provisioningJob.findFirst({
            where: {
                serviceId,
                status: { in: [JobStatus.PENDING, JobStatus.RUNNING] },
            },
        });

        if (activeJob) {
            throw new ConflictException(
                `Service '${serviceId}' already has an active provisioning job: ${activeJob.id}`,
            );
        }

        const logReference = this.buildLogReference(service.name, uuidv4());

        const job = await this.prisma.provisioningJob.create({
            data: {
                serviceId,
                type,
                status: JobStatus.PENDING,
                logGroupName: logReference.logGroupName,
                logStreamName: logReference.logStreamName,
                attemptNumber: 1,
                maxAttempts: type === JobType.DESTROY ? 1 : 3,
            },
        });

        this.logger.log(
            `Provisioning job created: ${job.id} (type=${type}) for service: ${serviceId}`,
        );

        return job;
    }

    async findJob(jobId: string): Promise<ProvisioningJob> {
        const job = await this.prisma.provisioningJob.findUnique({
            where: { id: jobId },
            include: { service: true },
        });

        if (!job) {
            throw new NotFoundException(`Provisioning job '${jobId}' not found`);
        }

        return job;
    }

    async findJobsByService(
        serviceId: string,
        params?: { skip?: number; take?: number },
    ): Promise<{ data: ProvisioningJob[]; total: number }> {
        const [data, total] = await this.prisma.$transaction([
            this.prisma.provisioningJob.findMany({
                where: { serviceId },
                skip: params?.skip ?? 0,
                take: params?.take ?? 20,
                orderBy: { createdAt: 'desc' },
            }),
            this.prisma.provisioningJob.count({ where: { serviceId } }),
        ]);

        return { data, total };
    }

    async updateJobStatus(
        jobId: string,
        status: JobStatus,
        extra?: {
            planHash?: string;
            errorMessage?: string;
            startedAt?: Date;
            completedAt?: Date;
            attemptNumber?: number;
        },
    ): Promise<ProvisioningJob> {
        return this.prisma.provisioningJob.update({
            where: { id: jobId },
            data: {
                status,
                ...extra,
            },
        });
    }

    private buildLogReference(
        serviceName: string,
        jobId: string,
    ): JobLogReference {
        return {
            logGroupName: `${this.logGroupPrefix}/services/${serviceName}`,
            logStreamName: `jobs/${jobId}`,
        };
    }
}
