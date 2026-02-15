import { Controller, Get } from '@nestjs/common';
import {
    HealthCheck,
    HealthCheckService,
    HealthCheckResult,
    PrismaHealthIndicator,
    DiskHealthIndicator,
    MemoryHealthIndicator,
} from '@nestjs/terminus';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
    constructor(
        private readonly health: HealthCheckService,
        private readonly prismaHealth: PrismaHealthIndicator,
        private readonly disk: DiskHealthIndicator,
        private readonly memory: MemoryHealthIndicator,
        private readonly prisma: PrismaService,
    ) { }

    @Get()
    @HealthCheck()
    async check(): Promise<HealthCheckResult> {
        return this.health.check([
            () =>
                this.prismaHealth.pingCheck('database', this.prisma, {
                    timeout: 3000,
                }),
            () =>
                this.disk.checkStorage('disk', {
                    path: '/',
                    thresholdPercent: 0.9,
                }),
            () =>
                this.memory.checkHeap('memory_heap', 256 * 1024 * 1024),
            () =>
                this.memory.checkRSS('memory_rss', 512 * 1024 * 1024),
        ]);
    }

    @Get('ready')
    @HealthCheck()
    async readiness(): Promise<HealthCheckResult> {
        return this.health.check([
            () =>
                this.prismaHealth.pingCheck('database', this.prisma, {
                    timeout: 3000,
                }),
        ]);
    }
}
