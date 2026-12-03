# ADR 0002: ECS Fargate behind CloudFront instead of Lambda

**Status:** accepted

## Context

The app streams answers token by token over Server-Sent Events, keeps a database connection pool, and parses uploaded PDFs. It could run on Lambda (with a response-streaming function URL) or on ECS Fargate.

## Decision

Run one container on ECS Fargate behind an ALB, with CloudFront in front.

## Why

- **Streaming and long requests.** A long-lived HTTP server streams SSE naturally. On Lambda, streaming needs function URLs or API Gateway response streaming, plus a different handler.
- **Database connections.** A process keeps a small connection pool. Many concurrent Lambdas need RDS Proxy (extra cost) to avoid exhausting connections.
- **No cold starts** while a client tries the demo.
- **The same container** runs locally with `docker compose`, in CI and in production.
- **Safe deploys.** Rolling deployments with the circuit breaker roll back automatically when health checks fail.

## Trade-offs

- A Fargate task and an ALB cost money even when idle. `desired_count = 0` pauses the app between demos.
- No NAT gateway: tasks run in public subnets with public IPs so they can reach Bedrock and ECR. Inbound traffic is still limited to the ALB's security group. For a client with stricter requirements, move the tasks to private subnets and add VPC endpoints (Bedrock, ECR, Secrets Manager, CloudWatch Logs, S3) or a NAT gateway.
