import { IsOptional, IsEnum, IsString, IsBoolean } from 'class-validator';
import { ServiceStatus } from '@prisma/client';

export class UpdateServiceDto {
    @IsString()
    @IsOptional()
    @IsEnum(['t3.micro', 't3.small', 't3.medium', 't3.large', 't3.xlarge'], {
        message: 'Instance type must be a supported ECS instance type.',
    })
    instanceType?: string;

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
}
