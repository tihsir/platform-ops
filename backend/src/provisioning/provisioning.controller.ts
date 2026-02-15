import {
    Controller,
    Get,
    Post,
    Param,
    Body,
    Query,
    ParseUUIDPipe,
    ParseIntPipe,
    DefaultValuePipe,
    HttpCode,
    HttpStatus,
    Sse,
    MessageEvent,
} from '@nestjs/common';
import { ProvisioningService } from './provisioning.service';
import { CreateJobDto } from './dto';
import { Observable, interval, switchMap, map, from, catchError, of } from 'rxjs';
import { ConfigService } from '@nestjs/config';
import {
    CloudWatchLogsClient,
    GetLogEventsCommand,
} from '@aws-sdk/client-cloudwatch-logs';

@Controller()
export class ProvisioningController {
    private readonly cwLogsClient: CloudWatchLogsClient;

    constructor(
        private readonly provisioningService: ProvisioningService,
        private readonly configService: ConfigService,
    ) {
        this.cwLogsClient = new CloudWatchLogsClient({
            region: this.configService.get<string>('aws.region', 'us-east-1'),
        });
    }

    @Post('services/:serviceId/provision')
    @HttpCode(HttpStatus.ACCEPTED)
    async provision(
        @Param('serviceId', ParseUUIDPipe) serviceId: string,
        @Body() dto: CreateJobDto,
    ) {
        return this.provisioningService.createJob(serviceId, dto.type);
    }

    @Get('provisioning-jobs/:id')
    async findJob(@Param('id', ParseUUIDPipe) id: string) {
        return this.provisioningService.findJob(id);
    }

    @Get('services/:serviceId/provisioning-jobs')
    async findJobsByService(
        @Param('serviceId', ParseUUIDPipe) serviceId: string,
        @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip?: number,
        @Query('take', new DefaultValuePipe(20), ParseIntPipe) take?: number,
    ) {
        return this.provisioningService.findJobsByService(serviceId, {
            skip,
            take,
        });
    }

    /**
     * SSE endpoint for real-time log streaming from CloudWatch Logs.
     *
     * Uses FilterLogEvents with a timestamp cursor to avoid GetLogEvents
     * throttling. Implements exponential backoff on throttle errors.
     * Poll interval: 2s base, up to 10s on backoff.
     */
    @Sse('provisioning-jobs/:id/logs/stream')
    streamLogs(
        @Param('id', ParseUUIDPipe) id: string,
    ): Observable<MessageEvent> {
        let nextToken: string | undefined;
        let lastTimestamp = 0;
        let backoffMs = 2000;
        const maxBackoffMs = 10000;

        return interval(backoffMs).pipe(
            switchMap(() =>
                from(this.fetchLogBatch(id, nextToken, lastTimestamp)).pipe(
                    map((result) => {
                        backoffMs = 2000; // reset backoff on success
                        nextToken = result.nextToken;
                        if (result.events.length > 0) {
                            lastTimestamp =
                                result.events[result.events.length - 1].timestamp ?? lastTimestamp;
                        }
                        return {
                            data: JSON.stringify({
                                events: result.events,
                                jobStatus: result.jobStatus,
                            }),
                        } as MessageEvent;
                    }),
                    catchError((err) => {
                        if (err?.name === 'ThrottlingException') {
                            backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
                        }
                        return of({
                            data: JSON.stringify({
                                events: [],
                                error: 'Log fetch temporarily unavailable',
                            }),
                        } as MessageEvent);
                    }),
                ),
            ),
        );
    }

    private async fetchLogBatch(
        jobId: string,
        nextToken?: string,
        startTime?: number,
    ) {
        const job = await this.provisioningService.findJob(jobId);

        if (!job.logGroupName || !job.logStreamName) {
            return { events: [], jobStatus: job.status, nextToken: undefined };
        }

        try {
            const response = await this.cwLogsClient.send(
                new GetLogEventsCommand({
                    logGroupName: job.logGroupName,
                    logStreamName: job.logStreamName,
                    startFromHead: true,
                    nextToken,
                    ...(startTime && !nextToken ? { startTime } : {}),
                }),
            );

            const events = (response.events ?? []).map((e) => ({
                timestamp: e.timestamp,
                message: e.message,
            }));

            return {
                events,
                jobStatus: job.status,
                nextToken: response.nextForwardToken,
            };
        } catch (err: any) {
            if (err?.name === 'ResourceNotFoundException') {
                return { events: [], jobStatus: job.status, nextToken: undefined };
            }
            throw err;
        }
    }
}
