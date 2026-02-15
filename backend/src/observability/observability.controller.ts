import {
    Controller,
    Post,
    Param,
    Body,
    ParseUUIDPipe,
    HttpCode,
    HttpStatus,
} from '@nestjs/common';
import { ObservabilityService } from './observability.service';
import { ServicesService } from '../services/services.service';
import { PrismaService } from '../prisma/prisma.service';

class GenerateObservabilityDto {
    snsTopicArn?: string;
    cpuThreshold?: number;
    memoryThreshold?: number;
    error5xxThreshold?: number;
}

@Controller('services')
export class ObservabilityController {
    constructor(
        private readonly observabilityService: ObservabilityService,
        private readonly servicesService: ServicesService,
        private readonly prisma: PrismaService,
    ) { }

    @Post(':id/generate-observability')
    @HttpCode(HttpStatus.OK)
    async generateObservability(
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: GenerateObservabilityDto,
    ) {
        const service = await this.servicesService.findOne(id);

        const dashboardConfig = {
            serviceName: service.name,
            region: service.region,
            ecsClusterName: 'platformops-cluster',
            ecsServiceName: `platformops-${service.name}`,
        };

        const alarmConfig = {
            ...dashboardConfig,
            cpuThreshold: dto.cpuThreshold ?? 80,
            memoryThreshold: dto.memoryThreshold ?? 80,
            error5xxThreshold: dto.error5xxThreshold ?? 10,
            snsTopicArn: dto.snsTopicArn ?? `arn:aws:sns:${service.region}:ACCOUNT:platformops-alerts`,
        };

        const dashboard = this.observabilityService.generateDashboard(dashboardConfig);
        const alarms = this.observabilityService.generateAlarms(alarmConfig);

        let sloConfig = await this.prisma.sloConfig.findUnique({
            where: { serviceId: id },
        });

        if (!sloConfig) {
            sloConfig = await this.prisma.sloConfig.create({
                data: { serviceId: id },
            });
        }

        const sloTemplate = this.observabilityService.generateSloConfig({
            serviceName: service.name,
            latencyThresholdMs: sloConfig.latencyThresholdMs,
            errorRateThreshold: sloConfig.errorRateThreshold,
        });

        return {
            serviceId: id,
            serviceName: service.name,
            dashboard,
            alarms,
            sloTemplate,
        };
    }
}
