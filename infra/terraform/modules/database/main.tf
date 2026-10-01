# RDS PostgreSQL 16 (solo plan §14): private subnets, reachable only from the box, TLS forced,
# encrypted, point-in-time recovery. The master password is generated and rotated by RDS in
# Secrets Manager; it never appears in Terraform state or variables.

variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "subnet_ids" {
  type = list(string)
}

variable "box_security_group_id" {
  type = string
}

variable "instance_class" {
  type = string
}

variable "allocated_storage_gb" {
  type    = number
  default = 20
}

variable "backup_retention_days" {
  type    = number
  default = 7
}

variable "final_snapshot" {
  description = "Take a final snapshot if the instance is ever destroyed (production: true)."
  type        = bool
}

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnet_ids
}

resource "aws_security_group" "db" {
  name        = "${var.name}-db"
  description = "PostgreSQL from the app box only"
  vpc_id      = var.vpc_id

  ingress {
    description     = "PostgreSQL from the box"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [var.box_security_group_id]
  }
}

resource "aws_db_parameter_group" "this" {
  name   = var.name
  family = "postgres16"

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }

  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
}

resource "aws_db_instance" "this" {
  identifier                  = var.name
  engine                      = "postgres"
  engine_version              = "16"
  instance_class              = var.instance_class
  allocated_storage           = var.allocated_storage_gb
  storage_type                = "gp3"
  storage_encrypted           = true
  db_name                     = "tatva"
  username                    = "tatva_owner"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.this.name
  vpc_security_group_ids      = [aws_security_group.db.id]
  parameter_group_name        = aws_db_parameter_group.this.name
  publicly_accessible         = false
  multi_az                    = false
  backup_retention_period     = var.backup_retention_days
  copy_tags_to_snapshot       = true
  deletion_protection         = true
  auto_minor_version_upgrade  = true
  skip_final_snapshot         = !var.final_snapshot
  final_snapshot_identifier   = var.final_snapshot ? "${var.name}-final" : null
}

output "endpoint" {
  value = aws_db_instance.this.address
}

output "port" {
  value = aws_db_instance.this.port
}

output "instance_id" {
  value = aws_db_instance.this.identifier
}

output "master_secret_arn" {
  description = "RDS-managed secret holding the owner password (read by the box for migrations)."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}
