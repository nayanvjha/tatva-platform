# Secrets Manager containers for one environment. Terraform creates the empty secrets only;
# values are written outside Terraform (P1-PROMPT-12) so they never enter state. Each secret
# holds a JSON object whose keys are the service's environment variables (see apps/*/.env.example).

variable "name" {
  type = string
}

locals {
  # api, worker and web are the running services; migrate is the migration owner's connection.
  secrets = ["api", "worker", "web", "migrate"]
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(local.secrets)
  name                    = "${var.name}/${each.key}"
  description             = "Tatva ${var.name} ${each.key} environment (JSON of env vars)"
  recovery_window_in_days = 7
}

output "arns" {
  value = { for k, s in aws_secretsmanager_secret.this : k => s.arn }
}

output "names" {
  value = { for k, s in aws_secretsmanager_secret.this : k => s.name }
}
