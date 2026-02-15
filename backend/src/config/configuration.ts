export default () => ({
    port: parseInt(process.env.PORT || '3000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',

    database: {
        url: process.env.DATABASE_URL,
    },

    redis: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
    },

    aws: {
        region: process.env.AWS_REGION || 'us-east-1',
        accountId: process.env.AWS_ACCOUNT_ID,
        workerRoleArn: process.env.WORKER_ROLE_ARN,
        terraformStateBucket: process.env.TERRAFORM_STATE_BUCKET || 'platformops-state-bucket',
        terraformLockTable: process.env.TERRAFORM_LOCK_TABLE || 'platformops-terraform-locks',
        cwLogGroupPrefix: process.env.CW_LOG_GROUP_PREFIX || '/platformops',
    },

    terraform: {
        binPath: process.env.TERRAFORM_BIN_PATH || 'terraform',
        executionTimeoutMs: parseInt(process.env.TERRAFORM_EXECUTION_TIMEOUT_MS || '900000', 10),
    },

    concurrency: {
        maxProvisioning: parseInt(process.env.MAX_PROVISIONING_CONCURRENCY || '3', 10),
        maxDriftCheck: parseInt(process.env.MAX_DRIFT_CHECK_CONCURRENCY || '2', 10),
    },

    throttle: {
        ttl: 60000,
        limit: 100,
    },
});
