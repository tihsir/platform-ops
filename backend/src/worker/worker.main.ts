import { NestFactory } from '@nestjs/core';
import { Module, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bull';

import configuration from '../config/configuration';
import { PrismaModule } from '../prisma/prisma.module';
import { LoggerModule } from '../common/logger/logger.module';
import { LoggerService } from '../common/logger/logger.service';
import { ServicesModule } from '../services/services.module';
import { QueueModule, PROVISIONING_QUEUE, DRIFT_CHECK_QUEUE } from '../queue';

import { TerraformExecutorService } from './terraform-executor.service';
import { IamCredentialsService } from './iam-credentials.service';
import { CloudWatchLogWriterService } from './cloudwatch-log-writer.service';
import { StateManagerService } from './state-manager.service';
import { ProvisioningProcessor } from './provisioning.processor';
import { DriftProcessor } from './drift.processor';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [configuration],
            envFilePath: ['.env', '.env.example'],
        }),
        ScheduleModule.forRoot(),
        PrismaModule,
        LoggerModule,
        ServicesModule,
        QueueModule,
    ],
    providers: [
        TerraformExecutorService,
        IamCredentialsService,
        CloudWatchLogWriterService,
        StateManagerService,
        ProvisioningProcessor,
        DriftProcessor,
    ],
})
class WorkerModule { }

async function bootstrap() {
    const logger = new Logger('Worker');

    const app = await NestFactory.createApplicationContext(WorkerModule, {
        bufferLogs: true,
    });

    const customLogger = app.get(LoggerService);
    app.useLogger(customLogger);

    const terraformExecutor = app.get(TerraformExecutorService);

    const shutdown = async (signal: string) => {
        logger.log(`Received ${signal}. Gracefully shutting down worker...`);
        terraformExecutor.killAllProcesses();
        await app.close();
        process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    logger.log('PlatformOps Provisioning Worker started');
    logger.log(
        `Listening on queues: ${PROVISIONING_QUEUE}, ${DRIFT_CHECK_QUEUE}`,
    );
}

bootstrap().catch((err) => {
    console.error('Worker failed to start:', err);
    process.exit(1);
});
