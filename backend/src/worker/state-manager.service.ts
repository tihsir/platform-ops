import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
} from '@aws-sdk/client-s3';
import { createHash } from 'crypto';

export interface TerraformStateRef {
    bucket: string;
    key: string;
    version: number;
    checksum: string;
}

@Injectable()
export class StateManagerService {
    private readonly logger = new Logger(StateManagerService.name);
    private readonly s3Client: S3Client;
    private readonly bucket: string;

    constructor(private readonly configService: ConfigService) {
        const region = this.configService.get<string>('aws.region', 'us-east-1');
        this.bucket = this.configService.get<string>(
            'aws.terraformStateBucket',
            'platformops-state-bucket',
        );
        this.s3Client = new S3Client({ region });
    }

    async storeConfig(
        serviceId: string,
        version: number,
        hclContent: string,
    ): Promise<TerraformStateRef> {
        const key = `services/${serviceId}/version/${version}/main.tf`;
        const checksum = createHash('sha256').update(hclContent).digest('hex');

        await this.s3Client.send(
            new PutObjectCommand({
                Bucket: this.bucket,
                Key: key,
                Body: hclContent,
                ContentType: 'text/plain',
                Metadata: {
                    checksum,
                    version: String(version),
                    serviceId,
                },
            }),
        );

        this.logger.log(
            `Stored Terraform config: s3://${this.bucket}/${key} (checksum: ${checksum.slice(0, 12)}...)`,
        );

        return { bucket: this.bucket, key, version, checksum };
    }

    async getConfig(serviceId: string, version: number): Promise<string | null> {
        const key = `services/${serviceId}/version/${version}/main.tf`;

        try {
            const response = await this.s3Client.send(
                new GetObjectCommand({ Bucket: this.bucket, Key: key }),
            );
            return (await response.Body?.transformToString()) ?? null;
        } catch (err: any) {
            if (err?.name === 'NoSuchKey') {
                return null;
            }
            throw err;
        }
    }

    async storePlanOutput(
        serviceId: string,
        version: number,
        planOutput: string,
    ): Promise<string> {
        const key = `services/${serviceId}/version/${version}/plan.out`;

        await this.s3Client.send(
            new PutObjectCommand({
                Bucket: this.bucket,
                Key: key,
                Body: planOutput,
                ContentType: 'application/octet-stream',
            }),
        );

        const planHash = createHash('sha256').update(planOutput).digest('hex');
        this.logger.log(`Stored plan output: s3://${this.bucket}/${key}`);
        return planHash;
    }

    buildBackendConfig(serviceId: string): Record<string, string> {
        return {
            bucket: this.bucket,
            key: `services/${serviceId}/terraform.tfstate`,
            region: this.configService.get<string>('aws.region', 'us-east-1'),
            dynamodb_table: this.configService.get<string>(
                'aws.terraformLockTable',
                'platformops-terraform-locks',
            ),
            encrypt: 'true',
        };
    }
}
