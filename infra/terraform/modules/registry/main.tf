# ECR repositories for the three release images. Images are immutable per tag (the commit SHA),
# scanned on push, and old untagged layers expire.

variable "prefix" {
  description = "Repository name prefix, e.g. tatva (repositories: tatva-api, tatva-worker, tatva-web)."
  type        = string
}

locals {
  images = ["api", "worker", "web"]
}

resource "aws_ecr_repository" "this" {
  for_each             = toset(local.images)
  name                 = "${var.prefix}-${each.key}"
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep the last 30 images (rollback window)"
        selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
        action       = { type = "expire" }
      }
    ]
  })
}

output "repository_arns" {
  value = [for r in aws_ecr_repository.this : r.arn]
}

output "registry" {
  description = "Registry host for ECR_REGISTRY in compose.yaml."
  value       = split("/", aws_ecr_repository.this["api"].repository_url)[0]
}
