import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    STSClient,
    AssumeRoleCommand,
    Credentials,
} from '@aws-sdk/client-sts';

export interface AssumedCredentials {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
    expiration: Date;
}

@Injectable()
export class IamCredentialsService {
    private readonly logger = new Logger(IamCredentialsService.name);
    private readonly stsClient: STSClient;
    private readonly roleArn: string;
    private readonly sessionDurationSeconds = 3600;
    private cachedCredentials: AssumedCredentials | null = null;

    constructor(private readonly configService: ConfigService) {
        const region = this.configService.get<string>('aws.region', 'us-east-1');
        this.roleArn = this.configService.get<string>('aws.workerRoleArn', '');
        this.stsClient = new STSClient({ region });
    }

    async getCredentials(): Promise<AssumedCredentials> {
        if (this.cachedCredentials && !this.isExpiringSoon(this.cachedCredentials)) {
            return this.cachedCredentials;
        }

        this.logger.log('Assuming IAM role for provisioning worker...');

        const command = new AssumeRoleCommand({
            RoleArn: this.roleArn,
            RoleSessionName: `platformops-worker-${Date.now()}`,
            DurationSeconds: this.sessionDurationSeconds,
        });

        const response = await this.stsClient.send(command);
        const creds = response.Credentials;

        if (!creds?.AccessKeyId || !creds?.SecretAccessKey || !creds?.SessionToken) {
            throw new Error('STS AssumeRole returned incomplete credentials');
        }

        this.cachedCredentials = {
            accessKeyId: creds.AccessKeyId,
            secretAccessKey: creds.SecretAccessKey,
            sessionToken: creds.SessionToken,
            expiration: creds.Expiration ?? new Date(Date.now() + this.sessionDurationSeconds * 1000),
        };

        this.logger.log(
            `IAM role assumed successfully, expires at ${this.cachedCredentials.expiration.toISOString()}`,
        );

        return this.cachedCredentials;
    }

    getEnvironmentVariables(creds: AssumedCredentials): Record<string, string> {
        return {
            AWS_ACCESS_KEY_ID: creds.accessKeyId,
            AWS_SECRET_ACCESS_KEY: creds.secretAccessKey,
            AWS_SESSION_TOKEN: creds.sessionToken,
        };
    }

    invalidateCache(): void {
        this.cachedCredentials = null;
    }

    private isExpiringSoon(creds: AssumedCredentials): boolean {
        const bufferMs = 5 * 60 * 1000;
        return creds.expiration.getTime() - Date.now() < bufferMs;
    }
}
