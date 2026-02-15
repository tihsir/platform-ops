import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import { createLogger, format, transports, Logger as WinstonLogger } from 'winston';

@Injectable()
export class LoggerService implements NestLoggerService {
    private readonly logger: WinstonLogger;

    constructor() {
        const isProduction = process.env.NODE_ENV === 'production';

        this.logger = createLogger({
            level: isProduction ? 'info' : 'debug',
            format: format.combine(
                format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
                format.errors({ stack: true }),
                isProduction
                    ? format.json()
                    : format.combine(format.colorize(), format.simple()),
            ),
            defaultMeta: { service: 'platformops-api' },
            transports: [new transports.Console()],
        });
    }

    log(message: string, context?: string): void {
        this.logger.info(message, { context });
    }

    error(message: string, trace?: string, context?: string): void {
        this.logger.error(message, { trace, context });
    }

    warn(message: string, context?: string): void {
        this.logger.warn(message, { context });
    }

    debug(message: string, context?: string): void {
        this.logger.debug(message, { context });
    }

    verbose(message: string, context?: string): void {
        this.logger.verbose(message, { context });
    }
}
