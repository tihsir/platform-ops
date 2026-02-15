import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    CloudWatchLogsClient,
    CreateLogGroupCommand,
    CreateLogStreamCommand,
    PutLogEventsCommand,
    ResourceAlreadyExistsException,
} from '@aws-sdk/client-cloudwatch-logs';

const MAX_LOG_LINES_PER_JOB = 10000;
const MAX_BATCH_SIZE = 25;

@Injectable()
export class CloudWatchLogWriterService {
    private readonly logger = new Logger(CloudWatchLogWriterService.name);
    private readonly cwClient: CloudWatchLogsClient;
    private sequenceTokens = new Map<string, string | undefined>();
    private lineCounters = new Map<string, number>();

    constructor(private readonly configService: ConfigService) {
        this.cwClient = new CloudWatchLogsClient({
            region: this.configService.get<string>('aws.region', 'us-east-1'),
        });
    }

    async ensureLogStream(
        logGroupName: string,
        logStreamName: string,
    ): Promise<void> {
        try {
            await this.cwClient.send(
                new CreateLogGroupCommand({ logGroupName }),
            );
            this.logger.debug(`Created log group: ${logGroupName}`);
        } catch (err: any) {
            if (!(err instanceof ResourceAlreadyExistsException)) {
                throw err;
            }
        }

        try {
            await this.cwClient.send(
                new CreateLogStreamCommand({ logGroupName, logStreamName }),
            );
            this.logger.debug(`Created log stream: ${logStreamName}`);
        } catch (err: any) {
            if (!(err instanceof ResourceAlreadyExistsException)) {
                throw err;
            }
        }

        const streamKey = `${logGroupName}::${logStreamName}`;
        this.lineCounters.set(streamKey, 0);
    }

    async writeLine(
        logGroupName: string,
        logStreamName: string,
        message: string,
    ): Promise<void> {
        await this.writeLines(logGroupName, logStreamName, [message]);
    }

    async writeLines(
        logGroupName: string,
        logStreamName: string,
        messages: string[],
    ): Promise<void> {
        const streamKey = `${logGroupName}::${logStreamName}`;
        const currentCount = this.lineCounters.get(streamKey) ?? 0;

        if (currentCount >= MAX_LOG_LINES_PER_JOB) {
            this.logger.warn(
                `Log line cap (${MAX_LOG_LINES_PER_JOB}) reached for ${streamKey}, discarding`,
            );
            return;
        }

        const remaining = MAX_LOG_LINES_PER_JOB - currentCount;
        const linesToWrite = messages.slice(0, remaining);

        for (let i = 0; i < linesToWrite.length; i += MAX_BATCH_SIZE) {
            const batch = linesToWrite.slice(i, i + MAX_BATCH_SIZE);
            const now = Date.now();

            const command = new PutLogEventsCommand({
                logGroupName,
                logStreamName,
                sequenceToken: this.sequenceTokens.get(streamKey),
                logEvents: batch.map((msg, idx) => ({
                    timestamp: now + idx,
                    message: msg,
                })),
            });

            try {
                const response = await this.cwClient.send(command);
                this.sequenceTokens.set(streamKey, response.nextSequenceToken);
            } catch (err: any) {
                if (err?.name === 'InvalidSequenceTokenException') {
                    this.sequenceTokens.set(streamKey, err.expectedSequenceToken);
                    const retryCommand = new PutLogEventsCommand({
                        logGroupName,
                        logStreamName,
                        sequenceToken: err.expectedSequenceToken,
                        logEvents: batch.map((msg, idx) => ({
                            timestamp: now + idx,
                            message: msg,
                        })),
                    });
                    const response = await this.cwClient.send(retryCommand);
                    this.sequenceTokens.set(streamKey, response.nextSequenceToken);
                } else {
                    throw err;
                }
            }
        }

        this.lineCounters.set(streamKey, currentCount + linesToWrite.length);
    }

    cleanup(logGroupName: string, logStreamName: string): void {
        const streamKey = `${logGroupName}::${logStreamName}`;
        this.sequenceTokens.delete(streamKey);
        this.lineCounters.delete(streamKey);
    }
}
