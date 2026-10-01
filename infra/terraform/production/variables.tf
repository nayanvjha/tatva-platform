variable "github_repository" {
  description = "owner/name allowed to deploy through GitHub OIDC."
  type        = string
  default     = "nayanvjha/tatva-platform"
}

variable "route53_zone_id" {
  description = "Hosted zone of the Tatva domain (founder: open question 2)."
  type        = string
}

variable "public_host" {
  description = "Public web host for this environment, e.g. the staging subdomain."
  type        = string
}

variable "admin_host" {
  description = "Admin web host for this environment."
  type        = string
}

variable "alarm_email" {
  description = "Alarm destination (open question 8)."
  type        = string
  default     = null
}
