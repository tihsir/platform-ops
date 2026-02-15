import {
    IsString,
    IsBoolean,
    IsOptional,
    IsEnum,
    MinLength,
    MaxLength,
    Matches,
} from 'class-validator';

const SUPPORTED_RUNTIMES = [
    'node18',
    'node20',
    'python3.11',
    'python3.12',
    'java17',
    'java21',
    'go1.21',
    'go1.22',
    'dotnet8',
] as const;

type SupportedRuntime = (typeof SUPPORTED_RUNTIMES)[number];

export class CreateServiceDto {
    @IsString()
    @MinLength(3)
    @MaxLength(64)
    @Matches(/^[a-z][a-z0-9-]*[a-z0-9]$/, {
        message:
            'Service name must start with a lowercase letter, contain only lowercase alphanumeric characters and hyphens, and end with an alphanumeric character.',
    })
    name: string;

    @IsEnum(SUPPORTED_RUNTIMES, {
        message: `Runtime must be one of: ${SUPPORTED_RUNTIMES.join(', ')}`,
    })
    runtime: SupportedRuntime;

    @IsBoolean()
    @IsOptional()
    enableDatabase?: boolean;

    @IsBoolean()
    @IsOptional()
    enableCache?: boolean;

    @IsString()
    @IsOptional()
    @IsEnum(['us-east-1', 'us-west-2', 'eu-west-1', 'eu-central-1', 'ap-southeast-1'], {
        message: 'Region must be a supported AWS region.',
    })
    region?: string;

    @IsString()
    @IsOptional()
    @IsEnum(['t3.micro', 't3.small', 't3.medium', 't3.large', 't3.xlarge'], {
        message: 'Instance type must be a supported ECS instance type.',
    })
    instanceType?: string;
}
