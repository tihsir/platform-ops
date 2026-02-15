import {
    Injectable,
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY, Role } from './roles.decorator';
import { Request } from 'express';

interface AuthenticatedRequest extends Request {
    user?: { id: string; roles: Role[] };
}

@Injectable()
export class RolesGuard implements CanActivate {
    private readonly logger = new Logger(RolesGuard.name);

    constructor(private readonly reflector: Reflector) { }

    canActivate(context: ExecutionContext): boolean {
        const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        if (!requiredRoles || requiredRoles.length === 0) {
            return true;
        }

        const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
        const user = request.user;

        if (!user) {
            throw new ForbiddenException('Authentication required');
        }

        const hasRole = user.roles.some((role) => requiredRoles.includes(role));
        if (!hasRole) {
            this.logger.warn(
                `Access denied for user ${user.id}: requires ${requiredRoles.join(', ')}, has ${user.roles.join(', ')}`,
            );
            throw new ForbiddenException(
                `Insufficient permissions. Required roles: ${requiredRoles.join(', ')}`,
            );
        }

        return true;
    }
}
