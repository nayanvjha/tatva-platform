# One Tatva environment (solo plan §14, T-1): VPC without NAT, one Graviton box with SSM and
# IMDSv2, private RDS PostgreSQL 16, S3 + CloudFront media, ECR, Secrets Manager containers,
# GitHub OIDC deploy role, CloudTrail and alarms, DNS for the two web hosts.
# Staging and production differ only in the inputs their root modules pass.

variable "env" {
  description = "staging or production"
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env)
    error_message = "env must be staging or production."
  }
}

variable "azs" {
  type = list(string)
}

variable "vpc_cidr" {
  type = string
}

variable "instance_type" {
  type = string
}

variable "db_instance_class" {
  type = string
}

variable "db_final_snapshot" {
  type = bool
}

variable "github_repository" {
  type = string
}

variable "github_subject" {
  type = string
}

variable "create_oidc_provider" {
  type = bool
}

variable "route53_zone_id" {
  type = string
}

variable "public_host" {
  type = string
}

variable "admin_host" {
  type = string
}

variable "alarm_email" {
  type    = string
  default = null
}

variable "log_retention_days" {
  type = number
}

variable "promote_from_env" {
  description = "Production: the environment whose images are promoted (staging). Null for staging."
  type        = string
  default     = null
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  name = "tatva-${var.env}"
  promote_from_repository_arns = var.promote_from_env == null ? [] : [
    for image in ["api", "worker", "web"] :
    "arn:aws:ecr:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:repository/tatva-${var.promote_from_env}-${image}"
  ]
}

module "network" {
  source = "../network"
  name   = local.name
  cidr   = var.vpc_cidr
  azs    = var.azs
}

module "registry" {
  source = "../registry"
  # ECR repositories are per environment so a staging push can never overwrite production tags.
  prefix = local.name
}

module "secrets" {
  source = "../secrets"
  name   = local.name
}

module "compute" {
  source              = "../compute"
  name                = local.name
  env                 = var.env
  vpc_id              = module.network.vpc_id
  subnet_id           = module.network.public_subnet_ids[0]
  instance_type       = var.instance_type
  secret_arns         = concat(values(module.secrets.arns), [module.database.master_secret_arn])
  ecr_repository_arns = module.registry.repository_arns
  bucket_arns         = module.storage.bucket_arns
}

module "database" {
  source                = "../database"
  name                  = local.name
  vpc_id                = module.network.vpc_id
  subnet_ids            = module.network.private_subnet_ids
  box_security_group_id = module.compute.security_group_id
  instance_class        = var.db_instance_class
  final_snapshot        = var.db_final_snapshot
}

module "storage" {
  source = "../storage"
  name   = local.name
}

module "identity" {
  source               = "../identity"
  name                 = local.name
  github_repository    = var.github_repository
  github_subject       = var.github_subject
  create_oidc_provider = var.create_oidc_provider
  ecr_repository_arns  = module.registry.repository_arns
  instance_arn         = module.compute.instance_arn

  promote_from_repository_arns = local.promote_from_repository_arns
}

module "observability" {
  source             = "../observability"
  name               = local.name
  instance_id        = module.compute.instance_id
  db_instance_id     = module.database.instance_id
  alarm_email        = var.alarm_email
  log_retention_days = var.log_retention_days
}

module "dns" {
  source    = "../dns"
  zone_id   = var.route53_zone_id
  hostnames = [var.public_host, var.admin_host]
  box_ip    = module.compute.public_ip
}

output "instance_id" {
  value = module.compute.instance_id
}

output "box_ip" {
  value = module.compute.public_ip
}

output "deploy_role_arn" {
  value = module.identity.deploy_role_arn
}

output "ecr_registry" {
  value = module.registry.registry
}

output "secret_names" {
  value = module.secrets.names
}

output "image_prefix" {
  value = local.name
}

output "db_endpoint" {
  value = module.database.endpoint
}

output "db_master_secret_arn" {
  value = module.database.master_secret_arn
}

output "media_domain" {
  value = module.storage.media_domain
}

output "private_bucket" {
  value = module.storage.private_bucket
}

output "media_bucket" {
  value = module.storage.media_bucket
}
