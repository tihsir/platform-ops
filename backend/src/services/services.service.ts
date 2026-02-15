import {
    Injectable,
    ConflictException,
    NotFoundException,
    Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateServiceDto, UpdateServiceDto } from './dto';
import { Service, ServiceStatus, Prisma } from '@prisma/client';
import { createHash } from 'crypto';

// TODO(phase-2): add soft-delete, search/filter params, cursor-based pagination

@Injectable()
export class ServicesService {
    private readonly logger = new Logger(ServicesService.name);

    constructor(private readonly prisma: PrismaService) { }

    async create(dto: CreateServiceDto): Promise<Service> {
        const existing = await this.prisma.service.findUnique({
            where: { name: dto.name },
        });

        if (existing) {
            throw new ConflictException(`Service with name '${dto.name}' already exists`);
        }

        const configChecksum = this.computeChecksum(dto);

        const service = await this.prisma.service.create({
            data: {
                name: dto.name,
                runtime: dto.runtime,
                enableDatabase: dto.enableDatabase ?? false,
                enableCache: dto.enableCache ?? false,
                region: dto.region ?? 'us-east-1',
                instanceType: dto.instanceType ?? 't3.small',
                status: ServiceStatus.PENDING,
                configVersion: 1,
                configChecksum,
            },
        });

        this.logger.log(`Service created: ${service.id} (${service.name})`);
        return service;
    }

    async findAll(params?: {
        status?: ServiceStatus;
        skip?: number;
        take?: number;
    }): Promise<{ data: Service[]; total: number }> {
        const where: Prisma.ServiceWhereInput = {};
        if (params?.status) {
            where.status = params.status;
        }

        const [data, total] = await this.prisma.$transaction([
            this.prisma.service.findMany({
                where,
                skip: params?.skip ?? 0,
                take: params?.take ?? 50,
                orderBy: { createdAt: 'desc' },
                include: {
                    sloConfig: true,
                    _count: { select: { provisioningJobs: true } },
                },
            }),
            this.prisma.service.count({ where }),
        ]);

        return { data, total };
    }

    async findOne(id: string): Promise<Service> {
        const service = await this.prisma.service.findUnique({
            where: { id },
            include: {
                provisioningJobs: {
                    orderBy: { createdAt: 'desc' },
                    take: 10,
                },
                sloConfig: true,
            },
        });

        if (!service) {
            throw new NotFoundException(`Service with ID '${id}' not found`);
        }

        return service;
    }

    async update(id: string, dto: UpdateServiceDto): Promise<Service> {
        const service = await this.findOne(id);

        if (service.provisioningLock) {
            throw new ConflictException(
                `Service '${id}' is currently locked for provisioning`,
            );
        }

        const updateData: Prisma.ServiceUpdateInput = {};
        const configDiff: Record<string, { old: unknown; new: unknown }> = {};

        if (dto.instanceType !== undefined && dto.instanceType !== service.instanceType) {
            configDiff['instanceType'] = { old: service.instanceType, new: dto.instanceType };
            updateData.instanceType = dto.instanceType;
        }
        if (dto.enableDatabase !== undefined && dto.enableDatabase !== service.enableDatabase) {
            configDiff['enableDatabase'] = { old: service.enableDatabase, new: dto.enableDatabase };
            updateData.enableDatabase = dto.enableDatabase;
        }
        if (dto.enableCache !== undefined && dto.enableCache !== service.enableCache) {
            configDiff['enableCache'] = { old: service.enableCache, new: dto.enableCache };
            updateData.enableCache = dto.enableCache;
        }
        if (dto.region !== undefined && dto.region !== service.region) {
            configDiff['region'] = { old: service.region, new: dto.region };
            updateData.region = dto.region;
        }

        if (Object.keys(updateData).length === 0) {
            return service;
        }

        const mergedConfig = { ...service, ...dto };
        updateData.configChecksum = this.computeChecksum(mergedConfig);
        updateData.configVersion = { increment: 1 };

        const updated = await this.prisma.service.update({
            where: { id },
            data: updateData,
        });

        this.logger.log(
            `Service updated: ${id}, changes: ${JSON.stringify(configDiff)}`,
        );

        return updated;
    }

    async acquireProvisioningLock(serviceId: string): Promise<boolean> {
        try {
            await this.prisma.service.update({
                where: {
                    id: serviceId,
                    provisioningLock: false,
                },
                data: {
                    provisioningLock: true,
                    status: ServiceStatus.PROVISIONING,
                },
            });
            this.logger.log(`Provisioning lock acquired for service: ${serviceId}`);
            return true;
        } catch {
            this.logger.warn(
                `Failed to acquire provisioning lock for service: ${serviceId}`,
            );
            return false;
        }
    }

    async releaseProvisioningLock(
        serviceId: string,
        finalStatus: ServiceStatus,
    ): Promise<void> {
        await this.prisma.service.update({
            where: { id: serviceId },
            data: {
                provisioningLock: false,
                status: finalStatus,
            },
        });
        this.logger.log(
            `Provisioning lock released for service: ${serviceId}, status: ${finalStatus}`,
        );
    }

    async updateDriftCheckTimestamp(serviceId: string): Promise<void> {
        await this.prisma.service.update({
            where: { id: serviceId },
            data: { lastDriftCheckAt: new Date() },
        });
    }

    private computeChecksum(config: Record<string, unknown>): string {
        const relevant = {
            runtime: config.runtime,
            enableDatabase: config.enableDatabase,
            enableCache: config.enableCache,
            region: config.region,
            instanceType: config.instanceType,
        };
        return createHash('sha256')
            .update(JSON.stringify(relevant, Object.keys(relevant).sort()))
            .digest('hex');
    }
}
