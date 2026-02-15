/**
 * Bootstrap — Phase 1
 * TODO(phase-2): add Helmet, rate-limiting, and Swagger docs
 */
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { LoggerService } from './common/logger/logger.service';

async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
    });

    const logger = app.get(LoggerService);
    app.useLogger(logger);

    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
            transformOptions: { enableImplicitConversion: true },
        }),
    );

    app.enableCors({
        origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
        credentials: true,
    });

    const configService = app.get(ConfigService);
    const port = configService.get<number>('port', 3000);

    await app.listen(port);
    logger.log(`PlatformOps API running on port ${port}`, 'Bootstrap');
}

bootstrap();
