import { Injectable, Logger } from '@nestjs/common';

interface DashboardConfig {
    serviceName: string;
    region: string;
    ecsClusterName: string;
    ecsServiceName: string;
}

interface AlarmConfig {
    serviceName: string;
    region: string;
    ecsClusterName: string;
    ecsServiceName: string;
    cpuThreshold: number;
    memoryThreshold: number;
    error5xxThreshold: number;
    snsTopicArn: string;
}

@Injectable()
export class ObservabilityService {
    private readonly logger = new Logger(ObservabilityService.name);

    generateDashboard(config: DashboardConfig): object {
        const dashboard = {
            widgets: [
                {
                    type: 'metric',
                    x: 0,
                    y: 0,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'AWS/ECS',
                                'CPUUtilization',
                                'ClusterName',
                                config.ecsClusterName,
                                'ServiceName',
                                config.ecsServiceName,
                                { stat: 'Average', period: 300 },
                            ],
                        ],
                        title: `${config.serviceName} — CPU Utilization`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
                {
                    type: 'metric',
                    x: 12,
                    y: 0,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'AWS/ECS',
                                'MemoryUtilization',
                                'ClusterName',
                                config.ecsClusterName,
                                'ServiceName',
                                config.ecsServiceName,
                                { stat: 'Average', period: 300 },
                            ],
                        ],
                        title: `${config.serviceName} — Memory Utilization`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
                {
                    type: 'metric',
                    x: 0,
                    y: 6,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'AWS/ApplicationELB',
                                'HTTPCode_Target_5XX_Count',
                                'TargetGroup',
                                `targetgroup/platformops-${config.serviceName}-tg`,
                                { stat: 'Sum', period: 60 },
                            ],
                        ],
                        title: `${config.serviceName} — 5xx Errors`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
                {
                    type: 'metric',
                    x: 12,
                    y: 6,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'AWS/ApplicationELB',
                                'TargetResponseTime',
                                'TargetGroup',
                                `targetgroup/platformops-${config.serviceName}-tg`,
                                { stat: 'p99', period: 60 },
                            ],
                        ],
                        title: `${config.serviceName} — Response Time (p99)`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
                {
                    type: 'metric',
                    x: 0,
                    y: 12,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'AWS/ECS',
                                'RunningTaskCount',
                                'ClusterName',
                                config.ecsClusterName,
                                'ServiceName',
                                config.ecsServiceName,
                                { stat: 'Average', period: 60 },
                            ],
                        ],
                        title: `${config.serviceName} — Running Tasks`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
                {
                    type: 'metric',
                    x: 12,
                    y: 12,
                    width: 12,
                    height: 6,
                    properties: {
                        metrics: [
                            [
                                'PlatformOps',
                                'DriftDetected',
                                'ServiceId',
                                '${SERVICE_ID}',
                                { stat: 'Sum', period: 3600 },
                            ],
                        ],
                        title: `${config.serviceName} — Drift Detection`,
                        region: config.region,
                        view: 'timeSeries',
                    },
                },
            ],
        };

        this.logger.log(`Generated dashboard for service: ${config.serviceName}`);
        return dashboard;
    }

    generateAlarms(config: AlarmConfig): object[] {
        const alarms = [
            {
                AlarmName: `${config.serviceName}-high-cpu`,
                AlarmDescription: `CPU utilization exceeds ${config.cpuThreshold}% for ${config.serviceName}`,
                MetricName: 'CPUUtilization',
                Namespace: 'AWS/ECS',
                Statistic: 'Average',
                Period: 300,
                EvaluationPeriods: 3,
                Threshold: config.cpuThreshold,
                ComparisonOperator: 'GreaterThanThreshold',
                Dimensions: [
                    { Name: 'ClusterName', Value: config.ecsClusterName },
                    { Name: 'ServiceName', Value: config.ecsServiceName },
                ],
                AlarmActions: [config.snsTopicArn],
                TreatMissingData: 'notBreaching',
            },
            {
                AlarmName: `${config.serviceName}-high-memory`,
                AlarmDescription: `Memory utilization exceeds ${config.memoryThreshold}% for ${config.serviceName}`,
                MetricName: 'MemoryUtilization',
                Namespace: 'AWS/ECS',
                Statistic: 'Average',
                Period: 300,
                EvaluationPeriods: 3,
                Threshold: config.memoryThreshold,
                ComparisonOperator: 'GreaterThanThreshold',
                Dimensions: [
                    { Name: 'ClusterName', Value: config.ecsClusterName },
                    { Name: 'ServiceName', Value: config.ecsServiceName },
                ],
                AlarmActions: [config.snsTopicArn],
                TreatMissingData: 'notBreaching',
            },
            {
                AlarmName: `${config.serviceName}-5xx-errors`,
                AlarmDescription: `5xx error count exceeds ${config.error5xxThreshold} for ${config.serviceName}`,
                MetricName: 'HTTPCode_Target_5XX_Count',
                Namespace: 'AWS/ApplicationELB',
                Statistic: 'Sum',
                Period: 60,
                EvaluationPeriods: 5,
                Threshold: config.error5xxThreshold,
                ComparisonOperator: 'GreaterThanThreshold',
                Dimensions: [
                    {
                        Name: 'TargetGroup',
                        Value: `targetgroup/platformops-${config.serviceName}-tg`,
                    },
                ],
                AlarmActions: [config.snsTopicArn],
                TreatMissingData: 'notBreaching',
            },
        ];

        this.logger.log(`Generated ${alarms.length} alarms for service: ${config.serviceName}`);
        return alarms;
    }

    generateSloConfig(params: {
        serviceName: string;
        latencyThresholdMs: number;
        errorRateThreshold: number;
    }): object {
        return {
            apiVersion: 'platformops/v1',
            kind: 'ServiceLevelObjective',
            metadata: {
                name: `${params.serviceName}-slo`,
                labels: {
                    'platformops': 'true',
                    'service': params.serviceName,
                },
            },
            spec: {
                objectives: [
                    {
                        name: 'latency-p99',
                        target: 0.99,
                        indicator: {
                            type: 'latency',
                            threshold: `${params.latencyThresholdMs}ms`,
                            percentile: 'p99',
                        },
                    },
                    {
                        name: 'availability',
                        target: 1.0 - params.errorRateThreshold,
                        indicator: {
                            type: 'availability',
                            metric: 'error_rate',
                            threshold: params.errorRateThreshold,
                        },
                    },
                ],
                alerting: {
                    burnRate: {
                        windows: ['1h', '6h'],
                        threshold: 14.4,
                    },
                },
            },
        };
    }
}
