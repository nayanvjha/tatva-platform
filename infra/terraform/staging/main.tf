# Tatva staging: AWS Mumbai (ap-south-1). Every resource is tagged project=tatva, env=staging.

provider "aws" {
  region = "ap-south-1"
  default_tags {
    tags = { project = "tatva", env = "staging", managed_by = "terraform" }
  }
}

module "env" {
  source               = "../modules/environment"
  env                  = "staging"
  azs                  = ["ap-south-1a", "ap-south-1b"]
  vpc_cidr             = "10.20.0.0/16"
  instance_type        = "t4g.small"
  db_instance_class    = "db.t4g.micro"
  db_final_snapshot    = false
  github_repository    = var.github_repository
  github_subject       = "ref:refs/heads/main"
  create_oidc_provider = true
  route53_zone_id      = var.route53_zone_id
  public_host          = var.public_host
  admin_host           = var.admin_host
  alarm_email          = var.alarm_email
  log_retention_days   = 90
}
