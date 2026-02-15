import { Injectable, Logger } from '@nestjs/common';
import * as Handlebars from 'handlebars';

interface PipelineConfig {
  serviceName: string;
  runtime: string;
  region: string;
  ecsClusterName: string;
  ecsServiceName: string;
  containerPort: number;
}

const GITHUB_ACTIONS_TEMPLATE = `name: Deploy {{serviceName}}

on:
  push:
    branches: [main]
  workflow_dispatch:

env:
  AWS_REGION: {{region}}
  ECR_REPOSITORY: {{serviceName}}
  ECS_SERVICE: {{ecsServiceName}}
  ECS_CLUSTER: {{ecsClusterName}}
  CONTAINER_NAME: platformops-{{serviceName}}

permissions:
  id-token: write
  contents: read

jobs:
  test:
    name: Test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup runtime
        {{#if isNode}}
        uses: actions/setup-node@v4
        with:
          node-version: '{{nodeVersion}}'
          cache: 'npm'
        {{/if}}
        {{#if isPython}}
        uses: actions/setup-python@v5
        with:
          python-version: '{{pythonVersion}}'
        {{/if}}
        {{#if isJava}}
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '{{javaVersion}}'
        {{/if}}

      - name: Install dependencies
        {{#if isNode}}
        run: npm ci
        {{/if}}
        {{#if isPython}}
        run: pip install -r requirements.txt
        {{/if}}

      - name: Run tests
        {{#if isNode}}
        run: npm test
        {{/if}}
        {{#if isPython}}
        run: pytest
        {{/if}}
        {{#if isJava}}
        run: ./mvnw test
        {{/if}}

  build-and-deploy:
    name: Build & Deploy
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: \${{ secrets.AWS_DEPLOY_ROLE_ARN }}
          aws-region: \${{ env.AWS_REGION }}

      - name: Login to ECR
        id: login-ecr
        uses: aws-actions/amazon-ecr-login@v2

      - name: Build, tag, push image
        id: build-image
        env:
          ECR_REGISTRY: \${{ steps.login-ecr.outputs.registry }}
          IMAGE_TAG: \${{ github.sha }}
        run: |
          docker build \\
            --build-arg BUILD_DATE=$(date -u +"%Y-%m-%dT%H:%M:%SZ") \\
            --build-arg VCS_REF=\${{ github.sha }} \\
            -t $ECR_REGISTRY/$ECR_REPOSITORY:$IMAGE_TAG \\
            -t $ECR_REGISTRY/$ECR_REPOSITORY:latest \\
            .
          docker push $ECR_REGISTRY/$ECR_REPOSITORY:$IMAGE_TAG
          docker push $ECR_REGISTRY/$ECR_REPOSITORY:latest
          echo "image=$ECR_REGISTRY/$ECR_REPOSITORY:$IMAGE_TAG" >> $GITHUB_OUTPUT

      - name: Download task definition
        run: |
          aws ecs describe-task-definition \\
            --task-definition platformops-{{serviceName}} \\
            --query taskDefinition > task-definition.json

      - name: Update task definition
        id: task-def
        uses: aws-actions/amazon-ecs-render-task-definition@v1
        with:
          task-definition: task-definition.json
          container-name: \${{ env.CONTAINER_NAME }}
          image: \${{ steps.build-image.outputs.image }}

      - name: Deploy to ECS
        uses: aws-actions/amazon-ecs-deploy-task-definition@v2
        with:
          task-definition: \${{ steps.task-def.outputs.task-definition }}
          service: \${{ env.ECS_SERVICE }}
          cluster: \${{ env.ECS_CLUSTER }}
          wait-for-service-stability: true
          wait-for-minutes: 10
`;

// TODO(phase-2): add Go and .NET Dockerfile templates
const DOCKERFILE_TEMPLATE = `# Multi-stage Dockerfile — {{serviceName}}

{{#if isNode}}
# --- Build Stage ---
FROM node:{{nodeVersion}}-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production && \\
    cp -R node_modules /prod_modules && \\
    npm ci
COPY . .
RUN npm run build

# --- Production Stage ---
FROM node:{{nodeVersion}}-alpine AS production
RUN addgroup -g 1001 -S appuser && \\
    adduser -S appuser -u 1001
WORKDIR /app
COPY --from=builder /prod_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./
USER appuser
EXPOSE {{containerPort}}
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \\
  CMD wget -q --spider http://localhost:{{containerPort}}/health || exit 1
CMD ["node", "dist/main.js"]
{{/if}}

{{#if isPython}}
# --- Build Stage ---
FROM python:{{pythonVersion}}-slim AS builder
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# --- Production Stage ---
FROM python:{{pythonVersion}}-slim AS production
RUN useradd -m -u 1001 appuser
WORKDIR /app
COPY --from=builder /install /usr/local
COPY . .
USER appuser
EXPOSE {{containerPort}}
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \\
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:{{containerPort}}/health')" || exit 1
CMD ["python", "main.py"]
{{/if}}

{{#if isJava}}
# --- Build Stage ---
FROM eclipse-temurin:{{javaVersion}}-jdk-alpine AS builder
WORKDIR /app
COPY . .
RUN ./mvnw package -DskipTests

# --- Production Stage ---
FROM eclipse-temurin:{{javaVersion}}-jre-alpine AS production
RUN addgroup -g 1001 -S appuser && \\
    adduser -S appuser -u 1001
WORKDIR /app
COPY --from=builder /app/target/*.jar app.jar
USER appuser
EXPOSE {{containerPort}}
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \\
  CMD wget -q --spider http://localhost:{{containerPort}}/health || exit 1
CMD ["java", "-jar", "app.jar"]
{{/if}}

ARG BUILD_DATE
ARG VCS_REF
LABEL org.opencontainers.image.created="\${BUILD_DATE}" \\
      org.opencontainers.image.source="platformops" \\
      org.opencontainers.image.revision="\${VCS_REF}" \\
      org.opencontainers.image.title="{{serviceName}}"
`;

@Injectable()
export class CicdService {
  private readonly logger = new Logger(CicdService.name);
  private readonly actionsTemplate: HandlebarsTemplateDelegate;
  private readonly dockerfileTemplate: HandlebarsTemplateDelegate;

  constructor() {
    this.actionsTemplate = Handlebars.compile(GITHUB_ACTIONS_TEMPLATE);
    this.dockerfileTemplate = Handlebars.compile(DOCKERFILE_TEMPLATE);
  }

  generatePipeline(config: PipelineConfig): {
    githubActionsYaml: string;
    dockerfile: string;
  } {
    const templateData = this.buildTemplateData(config);

    const githubActionsYaml = this.actionsTemplate(templateData);
    const dockerfile = this.dockerfileTemplate(templateData);

    this.logger.log(`Generated CI/CD artifacts for service: ${config.serviceName}`);

    return { githubActionsYaml, dockerfile };
  }

  private buildTemplateData(config: PipelineConfig) {
    const runtimeInfo = this.parseRuntime(config.runtime);
    return {
      serviceName: config.serviceName,
      region: config.region,
      ecsClusterName: config.ecsClusterName,
      ecsServiceName: config.ecsServiceName,
      containerPort: config.containerPort || 3000,
      ...runtimeInfo,
    };
  }

  private parseRuntime(runtime: string) {
    const isNode = runtime.startsWith('node');
    const isPython = runtime.startsWith('python');
    const isJava = runtime.startsWith('java');
    const isGo = runtime.startsWith('go');
    const isDotnet = runtime.startsWith('dotnet');

    return {
      isNode,
      isPython,
      isJava,
      isGo,
      isDotnet,
      nodeVersion: isNode ? runtime.replace('node', '') : undefined,
      pythonVersion: isPython ? runtime.replace('python', '') : undefined,
      javaVersion: isJava ? runtime.replace('java', '') : undefined,
      goVersion: isGo ? runtime.replace('go', '') : undefined,
      dotnetVersion: isDotnet ? runtime.replace('dotnet', '') : undefined,
    };
  }
}
