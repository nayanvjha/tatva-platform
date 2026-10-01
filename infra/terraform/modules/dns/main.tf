# Route 53 records for one environment: the public and admin web hosts point at the box's
# Elastic IP (Caddy issues their certificates). Hostnames are inputs: the domains are a founder
# decision (open question 2) and are never hard-coded here.

variable "zone_id" {
  description = "Route 53 hosted zone id for the Tatva domain."
  type        = string
}

variable "hostnames" {
  description = "Fully qualified names served by the box, e.g. the public and admin hosts."
  type        = list(string)
}

variable "box_ip" {
  type = string
}

resource "aws_route53_record" "box" {
  for_each = toset(var.hostnames)
  zone_id  = var.zone_id
  name     = each.key
  type     = "A"
  ttl      = 300
  records  = [var.box_ip]
}

output "fqdns" {
  value = [for r in aws_route53_record.box : r.fqdn]
}
