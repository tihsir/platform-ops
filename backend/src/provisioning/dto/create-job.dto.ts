import { IsEnum, IsOptional } from 'class-validator';
import { JobType } from '@prisma/client';

export class CreateJobDto {
    @IsEnum(JobType, {
        message: 'Job type must be one of: PLAN, APPLY, DESTROY',
    })
    type: JobType;
}
