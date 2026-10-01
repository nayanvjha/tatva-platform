# Remote state in S3 with native locking (use_lockfile). Values are supplied at init and never
# committed: terraform init -backend-config=backend.hcl (see ../README.md).
terraform {
  backend "s3" {}
}
