import {
    Injectable,
    NestInterceptor,
    ExecutionContext,
    CallHandler,
    Logger,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditAction } from '@prisma/client';
import { Request } from 'express';

interface AuditableRequest extends Request {
    user?: { id: string };
}

const AUDITABLE_ROUTES: Record<
    string,
    { action: AuditAction; extractServiceId: (params: Record<string, string>) => string | null }
> = {
    'POST /services/:serviceId/provision': {
        action: AuditAction.PROVISION,
        extractServiceId: (p) => p.serviceId ?? null,
    },
    'PUT /services/:id': {
        action: AuditAction.UPDATE,
        extractServiceId: (p) => p.id ?? null,
    },
};

@Injectable()
export class AuditInterceptor implements NestInterceptor {
    private readonly logger = new Logger(AuditInterceptor.name);

    constructor(private readonly prisma: PrismaService) { }

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const httpCtx = context.switchToHttp();
        const request = httpCtx.getRequest<AuditableRequest>();
        const method = request.method;
        const routePattern = this.getRoutePattern(context);
        const routeKey = `${method} ${routePattern}`;

        const auditConfig = AUDITABLE_ROUTES[routeKey];
        if (!auditConfig) {
            return next.handle();
        }

        const userId = request.user?.id ?? 'system';
        const serviceId = auditConfig.extractServiceId(request.params);
        const requestBody = request.body;

        return next.handle().pipe(
            tap({
                next: async () => {
                    try {
                        await this.prisma.auditLog.create({
                            data: {
                                userId,
                                action: auditConfig.action,
                                serviceId,
                                configDiff: requestBody ?? undefined,
                            },
                        });
                        this.logger.debug(
                            `Audit log: ${auditConfig.action} on service ${serviceId} by ${userId}`,
                        );
                    } catch (err) {
                        this.logger.error('Failed to write audit log', err);
                    }
                },
            }),
        );
    }

    private getRoutePattern(context: ExecutionContext): string {
        const handler = context.getHandler();
        const controller = context.getClass();
        const controllerPath =
            Reflect.getMetadata('path', controller) ?? '';
        const handlerPath =
            Reflect.getMetadata('path', handler) ?? '';
        return `/${controllerPath}${handlerPath ? '/' + handlerPath : ''}`.replace(
            /\/+/g,
            '/',
        );
    }
}
