# The one application box per environment (T-1): Graviton EC2 running Docker Compose (caddy,
# web, api, worker, valkey). No SSH: access is through SSM Session Manager only; IMDSv2 required;
# only 80 and 443 are open. The instance role reads this environment's secrets and pulls images.

variable "name" {
  type = string
}

variable "env" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "subnet_id" {
  type = string
}

variable "instance_type" {
  type = string
}

variable "root_volume_gb" {
  type    = number
  default = 30
}

variable "secret_arns" {
  description = "Secrets Manager ARNs the box may read (this environment only)."
  type        = list(string)
}

variable "ecr_repository_arns" {
  type = list(string)
}

variable "bucket_arns" {
  description = "The private and media buckets of this environment (API and worker read and write)."
  type        = list(string)
}

data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_security_group" "box" {
  name        = "${var.name}-box"
  description = "Tatva ${var.env} box: HTTP and HTTPS in, everything out. No SSH."
  vpc_id      = var.vpc_id

  ingress {
    description = "HTTP (Caddy redirects to HTTPS and answers ACME challenges)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "Outbound: ECR, SSM, Secrets Manager, RDS, MSG91, Sentry"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

data "aws_iam_policy_document" "assume_ec2" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "box" {
  name               = "${var.name}-box"
  assume_role_policy = data.aws_iam_policy_document.assume_ec2.json
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.box.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy_attachment" "cloudwatch_agent" {
  role       = aws_iam_role.box.name
  policy_arn = "arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy"
}

data "aws_iam_policy_document" "box" {
  statement {
    sid       = "ReadOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = var.secret_arns
  }
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid       = "EcrPull"
    actions   = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
    resources = var.ecr_repository_arns
  }
  # Files (10 §6): presigned POST and GET are signed with this role; the worker reads quarantine,
  # writes derivatives and copies published ones to the media bucket. ListBucket lets a missing
  # object answer 404 (UPLOAD_MISSING) instead of 403.
  statement {
    sid       = "FileObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [for arn in var.bucket_arns : "${arn}/*"]
  }
  statement {
    sid       = "FileBuckets"
    actions   = ["s3:ListBucket"]
    resources = var.bucket_arns
  }
  # Image moderation (MVP-D-097). The action has no resource-level permissions.
  statement {
    sid       = "ImageModeration"
    actions   = ["rekognition:DetectModerationLabels"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "box" {
  name   = "${var.name}-box"
  role   = aws_iam_role.box.id
  policy = data.aws_iam_policy_document.box.json
}

resource "aws_iam_instance_profile" "box" {
  name = "${var.name}-box"
  role = aws_iam_role.box.name
}

resource "aws_instance" "box" {
  ami                    = data.aws_ssm_parameter.al2023_arm64.value
  instance_type          = var.instance_type
  subnet_id              = var.subnet_id
  vpc_security_group_ids = [aws_security_group.box.id]
  iam_instance_profile   = aws_iam_instance_profile.box.name
  # No key pair: SSM Session Manager is the only way in.

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2 # containers reach IMDSv2 through the Docker bridge
    http_endpoint               = "enabled"
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = var.root_volume_gb
    encrypted   = true
  }

  user_data = templatefile("${path.module}/user-data.sh", { env = var.env })

  lifecycle {
    # A newer AMI must not replace the running box; replace deliberately.
    ignore_changes = [ami, user_data]
  }

  tags = { Name = "${var.name}-box", role = "app-box" }
}

resource "aws_eip" "box" {
  domain   = "vpc"
  instance = aws_instance.box.id
  tags     = { Name = "${var.name}-box" }
}

output "instance_id" {
  value = aws_instance.box.id
}

output "instance_arn" {
  value = aws_instance.box.arn
}

output "public_ip" {
  value = aws_eip.box.public_ip
}

output "security_group_id" {
  value = aws_security_group.box.id
}
