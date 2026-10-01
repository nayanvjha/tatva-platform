# Tatva infrastructure (Terraform)

AWS Mumbai (`ap-south-1`), one root module per environment, shared modules underneath. Shape from `TATVA_SOLO_EXECUTION_PLAN_v1.0.md` §14 and T-1: one Graviton box running Docker Compose, RDS PostgreSQL 16, S3 and CloudFront, ECR, no NAT gateway, no SSH.

```
infra/terraform/
├── modules/
│   ├── environment/    wires the modules below for one environment
│   ├── network/        VPC, 2 public + 2 private subnets, no NAT, default SG closed
│   ├── compute/        t4g box: SSM only, IMDSv2 required, 80/443 in, no key pair; Elastic IP
│   ├── database/       RDS PG16 private, force_ssl, encrypted, PITR, RDS-managed password
│   ├── storage/        private + media buckets (public access blocked), CloudFront OAC for media
│   ├── registry/       ECR tatva-<env>-{api,worker,web}, immutable tags, scan on push
│   ├── secrets/        empty Secrets Manager containers tatva-<env>/{api,worker,web,migrate}
│   ├── identity/       GitHub OIDC deploy role (ECR push, SSM SendCommand on this box only)
│   ├── observability/  CloudTrail, SNS alarm topic, CPU/status/memory/disk/RDS alarms
│   └── dns/            A records for the public and admin hosts
├── staging/            t4g.small, db.t4g.micro, 90-day trail retention, creates the OIDC provider
└── production/         t4g.medium, final snapshot on destroy, 180-day trail retention,
                        trusts only the `production` GitHub environment, may copy staging images
```

## What CI checks (no credentials)

`terraform fmt -check -recursive` and, per environment, `terraform init -backend=false` plus `terraform validate`. A plan needs an AWS account (P1-PROMPT-11).

## Before the first apply (founder)

1. AWS account with root MFA, an SSO administrator and budget alerts; use SSO credentials only.
2. Domains: a Route 53 hosted zone; the public and admin host names per environment.
3. A state bucket (versioning, encryption, public access blocked), created once by hand.
4. An alarm email address.

## Apply staging

```bash
cd infra/terraform/staging
cat > backend.hcl <<'HCL'          # gitignored
bucket       = "<state bucket>"
key          = "staging/terraform.tfstate"
region       = "ap-south-1"
use_lockfile = true
encrypt      = true
HCL
cat > staging.tfvars <<'HCL'        # gitignored
route53_zone_id = "<zone id>"
public_host     = "<staging public host>"
admin_host      = "<staging admin host>"
alarm_email     = "<address>"
HCL
terraform init -backend-config=backend.hcl
terraform plan -var-file=staging.tfvars -out=plan
terraform apply plan
```

Then write the secret values (P1-PROMPT-12) and set the GitHub `staging` environment variables from `terraform output` (see `docs/deploy.md`).

## Apply production (week 3, spec §23 step 3)

Same steps in `infra/terraform/production` with `key = "production/terraform.tfstate"`. Staging must be applied first: production reuses the account's GitHub OIDC provider and reads the staging image repositories for promotion.

## Restore rehearsal (P1-PROMPT-15)

1. `aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier tatva-production --target-db-instance-identifier tatva-restore-test --use-latest-restorable-time --db-subnet-group-name tatva-production --no-publicly-accessible`
2. Record the start time; wait for `available`; connect from the box through SSM and run `SELECT count(*) FROM schema_migrations` (the migration runner's table).
3. Record the end time (RTO target 4 hours), then delete `tatva-restore-test` without a final snapshot.

## Rules

- No secret values in Terraform: Secrets Manager containers are empty here; the RDS password is managed by RDS.
- No NAT, ALB, ECS, ElastiCache or WAF (cut). Scaling trigger and its shape are in solo plan §14.
- A newer AMI never replaces the running box (`ignore_changes`); replace it deliberately.
