import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';

import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { LoggerModule } from './common/logger/logger.module';
import { ServicesModule } from './services/services.module';
import { ProvisioningModule } from './provisioning/provisioning.module';
import { QueueModule } from './queue/queue.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { CicdModule } from './cicd/cicd.module';
import { ObservabilityModule } from './observability/observability.module';
import { GovernanceModule } from './governance/governance.module';
import { RolesGuard } from './auth/roles.guard';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';


@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [configuration],
            envFilePath: ['.env', '.env.example'],
        }),

        ThrottlerModule.forRootAsync({
            imports: [ConfigModule],
            useFactory: (config: ConfigService) => [
                {
                    ttl: config.get<number>('throttle.ttl', 60000),
                    limit: config.get<number>('throttle.limit', 100),
                },
            ],
            inject: [ConfigService],
        }),

        ScheduleModule.forRoot(),

        PrismaModule,
        LoggerModule,
        QueueModule,
        AuthModule,
        ServicesModule,
        ProvisioningModule,
        HealthModule,
        CicdModule,
        ObservabilityModule,
        GovernanceModule,
    ],
    providers: [
        {
            provide: APP_FILTER,
            useClass: GlobalExceptionFilter,
        },
        {
            provide: APP_GUARD,
            useClass: ThrottlerGuard,
        },
        {
            provide: APP_GUARD,
            useClass: RolesGuard,
        },
        {
            provide: APP_INTERCEPTOR,
            useClass: AuditInterceptor,
        },
    ],
})
export class AppModule { }
