// TODO(phase-2): plug into OPA policy engine for dynamic governance rules
import { Injectable, Logger, BadRequestException } from '@nestjs/common';

export interface TagValidationResult {
    valid: boolean;
    errors: string[];
}

const REQUIRED_TAGS = ['platformops', 'service_id', 'env', 'owner'] as const;

const NAME_PREFIX_PATTERN = /^platformops-[a-z][a-z0-9-]+-[a-z]+$/;

export interface CostEstimate {
    monthly: number;
    breakdown: {
        component: string;
        monthlyCost: number;
        details: string;
    }[];
    assumptions: string[];
}

const PRICING_TIERS: Record<string, Record<string, number>> = {
    ecs: {
        't3.micro': 7.5,
        't3.small': 15.0,
        't3.medium': 30.0,
        't3.large': 60.0,
        't3.xlarge': 120.0,
    },
    rds: {
        'db.t3.micro': 13.0,
        'db.t3.small': 26.0,
        'db.t3.medium': 52.0,
        'db.t3.large': 104.0,
    },
    redis: {
        'cache.t3.micro': 12.0,
        'cache.t3.small': 24.0,
        'cache.t3.medium': 48.0,
    },
    storage: {
        'gp3_per_gb': 0.08,
        's3_per_gb': 0.023,
    },
    nat_gateway: {
        'hourly': 32.4,
    },
};

@Injectable()
export class GovernanceService {
    private readonly logger = new Logger(GovernanceService.name);

    validateTags(tags: Record<string, string>): TagValidationResult {
        const errors: string[] = [];

        for (const requiredTag of REQUIRED_TAGS) {
            if (!tags[requiredTag]) {
                errors.push(`Missing required tag: '${requiredTag}'`);
            }
        }

        if (tags['platformops'] && tags['platformops'] !== 'true') {
            errors.push(`Tag 'platformops' must be 'true', got '${tags['platformops']}'`);
        }

        if (tags['env'] && !['production', 'staging', 'development'].includes(tags['env'])) {
            errors.push(
                `Tag 'env' must be one of: production, staging, development. Got '${tags['env']}'`,
            );
        }

        return { valid: errors.length === 0, errors };
    }

    validateNamingConvention(resourceName: string): TagValidationResult {
        const errors: string[] = [];

        if (!resourceName.startsWith('platformops-')) {
            errors.push(
                `Resource name must start with 'platformops-' prefix. Got '${resourceName}'`,
            );
        }

        if (!NAME_PREFIX_PATTERN.test(resourceName)) {
            errors.push(
                `Resource name must match pattern: platformops-{serviceName}-{env}. Got '${resourceName}'`,
            );
        }

        if (resourceName.length > 63) {
            errors.push(
                `Resource name must be 63 characters or less. Got ${resourceName.length} characters`,
            );
        }

        return { valid: errors.length === 0, errors };
    }

    estimateCost(config: {
        instanceType: string;
        enableDatabase: boolean;
        enableCache: boolean;
        desiredCount?: number;
        dbStorageGb?: number;
    }): CostEstimate {
        const breakdown: CostEstimate['breakdown'] = [];
        const assumptions: string[] = [];

        const ecsInstanceCost = PRICING_TIERS.ecs[config.instanceType] ?? 30.0;
        const desiredCount = config.desiredCount ?? 2;
        const ecsMonthlyCost = ecsInstanceCost * desiredCount;
        breakdown.push({
            component: 'ECS Fargate',
            monthlyCost: ecsMonthlyCost,
            details: `${desiredCount}x ${config.instanceType} @ ~$${ecsInstanceCost}/mo each`,
        });
        assumptions.push(`ECS pricing based on Fargate ${config.instanceType} equivalent vCPU/memory`);

        if (config.enableDatabase) {
            const dbInstanceClass = this.mapToDbInstanceClass(config.instanceType);
            const dbCost = PRICING_TIERS.rds[dbInstanceClass] ?? 26.0;
            const storageCost = (config.dbStorageGb ?? 20) * PRICING_TIERS.storage.gp3_per_gb;
            breakdown.push({
                component: 'RDS PostgreSQL',
                monthlyCost: dbCost + storageCost,
                details: `${dbInstanceClass} + ${config.dbStorageGb ?? 20}GB gp3`,
            });
            assumptions.push('RDS pricing is on-demand, single-AZ');
        }

        if (config.enableCache) {
            const cacheNodeType = this.mapToCacheNodeType(config.instanceType);
            const redisCost = PRICING_TIERS.redis[cacheNodeType] ?? 12.0;
            breakdown.push({
                component: 'ElastiCache Redis',
                monthlyCost: redisCost,
                details: `1x ${cacheNodeType}`,
            });
            assumptions.push('Redis pricing is on-demand, single-node');
        }

        const stateCost = 1.0;
        breakdown.push({
            component: 'State Storage (S3 + DynamoDB)',
            monthlyCost: stateCost,
            details: 'Terraform state + lock table',
        });

        assumptions.push(
            'Costs are estimates based on us-east-1 on-demand pricing.',
            'Data transfer and NAT gateway costs are not included.',
            'Actual costs may vary based on usage patterns.',
        );

        const monthly = breakdown.reduce((sum, item) => sum + item.monthlyCost, 0);

        return { monthly: Math.round(monthly * 100) / 100, breakdown, assumptions };
    }

    private mapToDbInstanceClass(instanceType: string): string {
        const mapping: Record<string, string> = {
            't3.micro': 'db.t3.micro',
            't3.small': 'db.t3.small',
            't3.medium': 'db.t3.medium',
            't3.large': 'db.t3.large',
            't3.xlarge': 'db.t3.large',
        };
        return mapping[instanceType] ?? 'db.t3.small';
    }

    private mapToCacheNodeType(instanceType: string): string {
        const mapping: Record<string, string> = {
            't3.micro': 'cache.t3.micro',
            't3.small': 'cache.t3.micro',
            't3.medium': 'cache.t3.small',
            't3.large': 'cache.t3.medium',
            't3.xlarge': 'cache.t3.medium',
        };
        return mapping[instanceType] ?? 'cache.t3.micro';
    }
}
