import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { ConfigService, ConfigModule } from '@nestjs/config';

export const PROVISIONING_QUEUE = 'provisioning';
export const DRIFT_CHECK_QUEUE = 'drift-check';

@Module({
    imports: [
        BullModule.forRootAsync({
            imports: [ConfigModule],
            useFactory: (configService: ConfigService) => ({
                redis: {
                    host: configService.get<string>('redis.host', 'localhost'),
                    port: configService.get<number>('redis.port', 6379),
                },
                defaultJobOptions: {
                    removeOnComplete: 100,
                    removeOnFail: 200,
                    attempts: 1,
                },
            }),
            inject: [ConfigService],
        }),
        BullModule.registerQueue(
            {
                name: PROVISIONING_QUEUE,
                defaultJobOptions: {
                    attempts: 1,
                    backoff: {
                        type: 'exponential',
                        delay: 2000,
                    },
                },
            },
            {
                name: DRIFT_CHECK_QUEUE,
                defaultJobOptions: {
                    attempts: 1,
                    backoff: {
                        type: 'exponential',
                        delay: 5000,
                    },
                },
            },
        ),
    ],
    exports: [BullModule],
})
export class QueueModule { }
