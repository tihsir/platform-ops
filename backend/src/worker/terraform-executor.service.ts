import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, ChildProcess } from 'child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { IamCredentialsService, AssumedCredentials } from './iam-credentials.service';
import { CloudWatchLogWriterService } from './cloudwatch-log-writer.service';
import { StateManagerService } from './state-manager.service';

// TODO(phase-2): TF workspace isolation, provider mirror cache, plan-file validation

export interface TerraformResult {
    exitCode: number;
    planHash?: string;
    hasDrift?: boolean;
    error?: string;
}

interface ExecutionContext {
    workDir: string;
    logGroupName: string;
    logStreamName: string;
    credentials: AssumedCredentials;
    serviceId: string;
}

@Injectable()
export class TerraformExecutorService {
    private readonly logger = new Logger(TerraformExecutorService.name);
    private readonly terraformBin: string;
    private readonly executionTimeoutMs: number;
    private activeProcesses = new Map<string, ChildProcess>();

    constructor(
        private readonly configService: ConfigService,
        private readonly iamCredentials: IamCredentialsService,
        private readonly logWriter: CloudWatchLogWriterService,
        private readonly stateManager: StateManagerService,
    ) {
        this.terraformBin = this.configService.get<string>(
            'terraform.binPath',
            'terraform',
        );
        this.executionTimeoutMs = this.configService.get<number>(
            'terraform.executionTimeoutMs',
            900000,
        );
    }

    async executePlan(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
        configVersion: number,
    ): Promise<TerraformResult> {
        const ctx = await this.prepareContext(
            serviceId,
            hclContent,
            logGroupName,
            logStreamName,
        );

        try {
            await this.logWriter.ensureLogStream(logGroupName, logStreamName);

            await this.stateManager.storeConfig(serviceId, configVersion, hclContent);

            await this.logWriter.writeLine(
                logGroupName,
                logStreamName,
                '[platformops] Starting terraform init...',
            );

            const initResult = await this.runCommand(
                ctx,
                'init',
                [
                    '-input=false',
                    '-no-color',
                    ...this.buildBackendArgs(serviceId),
                ],
            );

            if (initResult.exitCode !== 0) {
                return { exitCode: initResult.exitCode, error: 'terraform init failed' };
            }

            await this.logWriter.writeLine(
                logGroupName,
                logStreamName,
                '[platformops] Starting terraform plan...',
            );

            const planResult = await this.runCommand(
                ctx,
                'plan',
                [
                    '-input=false',
                    '-no-color',
                    '-detailed-exitcode',
                    `-out=${join(ctx.workDir, 'tfplan')}`,
                ],
            );

            let planHash: string | undefined;
            if (planResult.exitCode === 0 || planResult.exitCode === 2) {
                planHash = await this.stateManager.storePlanOutput(
                    serviceId,
                    configVersion,
                    planResult.stdout,
                );
            }

            return {
                exitCode: planResult.exitCode,
                planHash,
                hasDrift: planResult.exitCode === 2,
            };
        } finally {
            await this.cleanupWorkDir(ctx.workDir);
            this.logWriter.cleanup(logGroupName, logStreamName);
        }
    }

    async executeApply(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
    ): Promise<TerraformResult> {
        const ctx = await this.prepareContext(
            serviceId,
            hclContent,
            logGroupName,
            logStreamName,
        );

        try {
            await this.logWriter.ensureLogStream(logGroupName, logStreamName);

            const initResult = await this.runCommand(
                ctx,
                'init',
                ['-input=false', '-no-color', ...this.buildBackendArgs(serviceId)],
            );

            if (initResult.exitCode !== 0) {
                return { exitCode: initResult.exitCode, error: 'terraform init failed' };
            }

            await this.logWriter.writeLine(
                logGroupName,
                logStreamName,
                '[platformops] Starting terraform apply...',
            );

            const applyResult = await this.runCommand(
                ctx,
                'apply',
                ['-input=false', '-no-color', '-auto-approve', `-lock-timeout=5m`],
            );

            return {
                exitCode: applyResult.exitCode,
                error: applyResult.exitCode !== 0 ? 'terraform apply failed' : undefined,
            };
        } finally {
            await this.cleanupWorkDir(ctx.workDir);
            this.logWriter.cleanup(logGroupName, logStreamName);
        }
    }

    async executeDestroy(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
    ): Promise<TerraformResult> {
        const ctx = await this.prepareContext(
            serviceId,
            hclContent,
            logGroupName,
            logStreamName,
        );

        try {
            await this.logWriter.ensureLogStream(logGroupName, logStreamName);

            const initResult = await this.runCommand(
                ctx,
                'init',
                ['-input=false', '-no-color', ...this.buildBackendArgs(serviceId)],
            );

            if (initResult.exitCode !== 0) {
                return { exitCode: initResult.exitCode, error: 'terraform init failed' };
            }

            await this.logWriter.writeLine(
                logGroupName,
                logStreamName,
                '[platformops] Starting terraform destroy...',
            );

            const destroyResult = await this.runCommand(
                ctx,
                'destroy',
                ['-input=false', '-no-color', '-auto-approve', `-lock-timeout=5m`],
            );

            return {
                exitCode: destroyResult.exitCode,
                error: destroyResult.exitCode !== 0
                    ? 'terraform destroy failed'
                    : undefined,
            };
        } finally {
            await this.cleanupWorkDir(ctx.workDir);
            this.logWriter.cleanup(logGroupName, logStreamName);
        }
    }

    async executeDriftCheck(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
    ): Promise<TerraformResult> {
        const ctx = await this.prepareContext(
            serviceId,
            hclContent,
            logGroupName,
            logStreamName,
        );

        try {
            await this.logWriter.ensureLogStream(logGroupName, logStreamName);

            const initResult = await this.runCommand(
                ctx,
                'init',
                ['-input=false', '-no-color', ...this.buildBackendArgs(serviceId)],
            );

            if (initResult.exitCode !== 0) {
                return { exitCode: initResult.exitCode, error: 'terraform init failed' };
            }

            await this.logWriter.writeLine(
                logGroupName,
                logStreamName,
                '[platformops] Running drift detection (terraform plan -detailed-exitcode)...',
            );

            const planResult = await this.runCommand(
                ctx,
                'plan',
                ['-input=false', '-no-color', '-detailed-exitcode'],
            );

            return {
                exitCode: planResult.exitCode,
                hasDrift: planResult.exitCode === 2,
            };
        } finally {
            await this.cleanupWorkDir(ctx.workDir);
            this.logWriter.cleanup(logGroupName, logStreamName);
        }
    }

    killProcess(serviceId: string): void {
        const proc = this.activeProcesses.get(serviceId);
        if (proc && !proc.killed) {
            this.logger.warn(`Killing Terraform process for service: ${serviceId}`);
            proc.kill('SIGTERM');
            setTimeout(() => {
                if (!proc.killed) {
                    proc.kill('SIGKILL');
                }
            }, 10000);
        }
    }

    killAllProcesses(): void {
        for (const [serviceId] of this.activeProcesses) {
            this.killProcess(serviceId);
        }
    }

    private async prepareContext(
        serviceId: string,
        hclContent: string,
        logGroupName: string,
        logStreamName: string,
    ): Promise<ExecutionContext> {
        const workDir = await mkdtemp(join(tmpdir(), `platformops-tf-${serviceId}-`));
        await writeFile(join(workDir, 'main.tf'), hclContent, 'utf-8');

        const credentials = await this.iamCredentials.getCredentials();

        return {
            workDir,
            logGroupName,
            logStreamName,
            credentials,
            serviceId,
        };
    }

    private runCommand(
        ctx: ExecutionContext,
        subcommand: string,
        args: string[],
    ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
        return new Promise((resolve, reject) => {
            const fullArgs = [subcommand, ...args];

            this.logger.debug(
                `Executing: ${this.terraformBin} ${fullArgs.join(' ')} in ${ctx.workDir}`,
            );

            const awsEnv = this.iamCredentials.getEnvironmentVariables(ctx.credentials);

            const proc = spawn(this.terraformBin, fullArgs, {
                cwd: ctx.workDir,
                env: {
                    ...process.env,
                    ...awsEnv,
                    TF_IN_AUTOMATION: '1',
                    TF_CLI_ARGS: '-no-color',
                    HOME: ctx.workDir,
                },
                stdio: ['ignore', 'pipe', 'pipe'],
            });

            this.activeProcesses.set(ctx.serviceId, proc);

            let stdout = '';
            let stderr = '';
            const lineBuffer: string[] = [];

            const flushLines = async () => {
                if (lineBuffer.length > 0) {
                    const batch = lineBuffer.splice(0, lineBuffer.length);
                    try {
                        await this.logWriter.writeLines(
                            ctx.logGroupName,
                            ctx.logStreamName,
                            batch,
                        );
                    } catch (err) {
                        this.logger.error('Failed to write log lines to CloudWatch', err);
                    }
                }
            };

            const flushInterval = setInterval(flushLines, 1000);

            proc.stdout.on('data', (data: Buffer) => {
                const text = data.toString();
                stdout += text;
                const lines = text.split('\n').filter((l: string) => l.trim());
                lineBuffer.push(...lines);
            });

            proc.stderr.on('data', (data: Buffer) => {
                const text = data.toString();
                stderr += text;
                const lines = text
                    .split('\n')
                    .filter((l: string) => l.trim())
                    .map((l: string) => `[stderr] ${l}`);
                lineBuffer.push(...lines);
            });

            const timeout = setTimeout(() => {
                this.logger.error(
                    `Terraform execution timed out after ${this.executionTimeoutMs}ms`,
                );
                proc.kill('SIGTERM');
                setTimeout(() => {
                    if (!proc.killed) proc.kill('SIGKILL');
                }, 10000);
            }, this.executionTimeoutMs);

            proc.on('close', async (code) => {
                clearTimeout(timeout);
                clearInterval(flushInterval);
                this.activeProcesses.delete(ctx.serviceId);

                await flushLines();

                const exitCode = code ?? 1;
                await this.logWriter.writeLine(
                    ctx.logGroupName,
                    ctx.logStreamName,
                    `[platformops] terraform ${subcommand} exited with code ${exitCode}`,
                );

                resolve({ exitCode, stdout, stderr });
            });

            proc.on('error', (err) => {
                clearTimeout(timeout);
                clearInterval(flushInterval);
                this.activeProcesses.delete(ctx.serviceId);
                reject(err);
            });
        });
    }

    private buildBackendArgs(serviceId: string): string[] {
        const config = this.stateManager.buildBackendConfig(serviceId);
        return [
            `-backend-config=bucket=${config.bucket}`,
            `-backend-config=key=${config.key}`,
            `-backend-config=region=${config.region}`,
            `-backend-config=dynamodb_table=${config.dynamodb_table}`,
            `-backend-config=encrypt=${config.encrypt}`,
        ];
    }

    private async cleanupWorkDir(workDir: string): Promise<void> {
        try {
            await rm(workDir, { recursive: true, force: true });
            this.logger.debug(`Cleaned up work directory: ${workDir}`);
        } catch (err) {
            this.logger.error(`Failed to clean up work directory: ${workDir}`, err);
        }
    }
}
