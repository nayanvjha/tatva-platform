# CloudTrail for the account trail of this environment, alarms for the box and the database,
# and an SNS topic for them. Memory and disk come from the CloudWatch agent on the box.

variable "name" {
  type = string
}

variable "instance_id" {
  type = string
}

variable "db_instance_id" {
  type = string
}

variable "alarm_email" {
  description = "Where alarms go. Null creates the topic without a subscriber (staging only)."
  type        = string
  default     = null
}

variable "log_retention_days" {
  description = "Retention for the trail's CloudWatch copy and the trail bucket (security logs)."
  type        = number
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

resource "aws_s3_bucket" "trail" {
  bucket = "${var.name}-trail"
}

resource "aws_s3_bucket_public_access_block" "trail" {
  bucket                  = aws_s3_bucket.trail.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id
  rule {
    id     = "expire"
    status = "Enabled"
    filter {}
    expiration {
      days = var.log_retention_days
    }
  }
}

data "aws_iam_policy_document" "trail" {
  statement {
    sid       = "AclCheck"
    actions   = ["s3:GetBucketAcl"]
    resources = [aws_s3_bucket.trail.arn]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
  }
  statement {
    sid       = "Write"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.trail.arn}/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
  }
}

resource "aws_s3_bucket_policy" "trail" {
  bucket = aws_s3_bucket.trail.id
  policy = data.aws_iam_policy_document.trail.json
}

resource "aws_cloudtrail" "this" {
  name                          = var.name
  s3_bucket_name                = aws_s3_bucket.trail.id
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
  depends_on                    = [aws_s3_bucket_policy.trail]
}

resource "aws_sns_topic" "alarms" {
  name = "${var.name}-alarms"
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == null ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = {
    cpu = {
      namespace = "AWS/EC2", metric = "CPUUtilization", threshold = 80, op = "GreaterThanThreshold"
      dims      = { InstanceId = var.instance_id }, stat = "Average"
    }
    status = {
      namespace = "AWS/EC2", metric = "StatusCheckFailed", threshold = 0, op = "GreaterThanThreshold"
      dims      = { InstanceId = var.instance_id }, stat = "Maximum"
    }
    memory = {
      namespace = "CWAgent", metric = "mem_used_percent", threshold = 85, op = "GreaterThanThreshold"
      dims      = { InstanceId = var.instance_id }, stat = "Average"
    }
    disk = {
      namespace = "CWAgent", metric = "disk_used_percent", threshold = 80, op = "GreaterThanThreshold"
      dims      = { InstanceId = var.instance_id, path = "/", fstype = "xfs" }, stat = "Average"
    }
    db_cpu = {
      namespace = "AWS/RDS", metric = "CPUUtilization", threshold = 80, op = "GreaterThanThreshold"
      dims      = { DBInstanceIdentifier = var.db_instance_id }, stat = "Average"
    }
    db_storage = {
      namespace = "AWS/RDS", metric = "FreeStorageSpace", threshold = 2147483648, op = "LessThanThreshold"
      dims      = { DBInstanceIdentifier = var.db_instance_id }, stat = "Minimum"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${var.name}-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dims
  statistic           = each.value.stat
  period              = 300
  evaluation_periods  = 2
  threshold           = each.value.threshold
  comparison_operator = each.value.op
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}
