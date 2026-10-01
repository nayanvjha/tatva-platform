output "instance_id" {
  value = module.env.instance_id
}

output "box_ip" {
  value = module.env.box_ip
}

output "deploy_role_arn" {
  value = module.env.deploy_role_arn
}

output "ecr_registry" {
  value = module.env.ecr_registry
}

output "secret_names" {
  value = module.env.secret_names
}

output "image_prefix" {
  value = module.env.image_prefix
}

output "db_endpoint" {
  value = module.env.db_endpoint
}

output "db_master_secret_arn" {
  value = module.env.db_master_secret_arn
}

output "media_domain" {
  value = module.env.media_domain
}
