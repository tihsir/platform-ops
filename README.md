# PlatformOps

Internal developer platform for provisioning and managing cloud infrastructure through a self-service portal.

> **Phase 1** — Core provisioning pipeline, governance checks, and dashboard UI.
> See the [Roadmap](#roadmap) section for what's planned next.

---

## Architecture

```
┌─────────────────┐        ┌────────────────┐        ┌───────────────────┐
│  Frontend (SPA) │───API──▶│  NestJS API    │──Queue─▶│  Worker Process   │
│  HTML/CSS/JS    │        │  (REST + SSE)  │        │  (BullMQ + TF)    │
└─────────────────┘        └────────────────┘        └───────────────────┘
                                  │                          │
                           ┌──────┴──────┐          ┌───────┴────────┐
                           │  PostgreSQL │          │  Terraform CLI │
                           │  (Prisma)   │          │  ↳ AWS/S3/DDB  │
                           └─────────────┘          └────────────────┘
```

| Layer     | Tech                                    |
|-----------|-----------------------------------------|
| Frontend  | Vanilla HTML/CSS/JS, dark theme         |
| API       | NestJS, Prisma, class-validator          |
| Worker    | BullMQ, Terraform CLI, AWS SDK v3        |
| Infra     | Terraform modules (ECS, RDS, Redis)      |
| State     | S3 + DynamoDB (remote TF state)          |
| Auth      | RBAC guards (JWT planned for phase 2)    |

## Getting Started

### Prerequisites

- Node.js 20+
- PostgreSQL 15+
- Redis 7+ (for BullMQ)
- Terraform 1.5+ (only needed for actual provisioning)

### Backend

```bash
cd backend
cp .env.example .env        # fill in your DB/Redis/AWS creds
npm install
npx prisma generate
npx prisma migrate dev --name init
npm run start:dev           # API on :3000
```

### Worker (separate terminal)

```bash
cd backend
npm run start:worker        # connects to same Redis queue
```

### Frontend

Open `frontend/index.html` directly, or serve it:

```bash
npx serve frontend          # serves on :3000 by default, pick a diff port
```

The frontend includes demo data that renders even without the backend running.

## Project Structure

```
platform-ops/
├── backend/
│   ├── src/
│   │   ├── auth/             # RBAC guards + decorators
│   │   ├── cicd/             # GH Actions + Dockerfile generation
│   │   ├── common/           # logger, filters, interceptors
│   │   ├── governance/       # tag/name validation, cost estimation
│   │   ├── health/           # healthcheck endpoint
│   │   ├── observability/    # CW dashboard + alarm generation
│   │   ├── prisma/           # Prisma service
│   │   ├── provisioning/     # job CRUD + SSE log streaming
│   │   ├── queue/            # BullMQ module
│   │   ├── services/         # service CRUD + locking
│   │   └── worker/           # TF executor, IAM, state mgmt, CW logs
│   ├── prisma/
│   │   └── schema.prisma
│   └── package.json
├── terraform/
│   ├── modules/              # ECS, RDS, Redis
│   └── iam/                  # worker IAM policy
└── frontend/
    ├── index.html
    ├── styles.css
    └── app.js
```

## Roadmap

- [x] **Phase 1** — Core provisioning, governance, dashboard
- [ ] **Phase 2** — JWT auth, React migration, WebSocket log streaming
- [ ] **Phase 3** — Multi-account support, cost anomaly detection, Slack integration

## License

Private — not licensed for redistribution.
