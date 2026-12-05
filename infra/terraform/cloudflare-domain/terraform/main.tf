terraform {
  required_version = ">= 1.15.0"

  # State lives on the platform (SB1): the runner exports TF_HTTP_* per job, so
  # this block stays empty — no S3 bucket, no AWS role, no workspaces.
  backend "http" {}

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.52"
    }
  }
}

# --- Providers ---

# Authenticates via the CLOUDFLARE_API_TOKEN env var (provider-native): the
# token is an orun-managed secret resolved into the job env at run time, so it
# never transits Terraform variables.
provider "cloudflare" {}

# --- Variables (standard Orun parameters) ---

variable "cloudflare_account_id" {
  type        = string
  sensitive   = true
  default     = ""
  description = "Cloudflare account ID (from CLOUDFLARE_ACCOUNT_ID env var)"
}

variable "orgName" {
  type    = string
  default = "sourceplane"
}

variable "owner" {
  type    = string
  default = "sourceplane"
}

variable "repo" {
  type    = string
  default = "fruit-core"
}

variable "namespace" {
  type    = string
  default = "sourceplane"
}

variable "namespacePrefix" {
  type    = string
  default = ""
}

variable "lane" {
  type    = string
  default = "verify"
}

variable "environment" {
  type    = string
  default = "stage"
}

variable "component" {
  type    = string
  default = "cloudflare-domain"
}

variable "stackName" {
  type    = string
  default = "cloudflare-domain"
}

variable "terraformDir" {
  type    = string
  default = "terraform"
}

variable "terraformVersion" {
  type    = string
  default = "1.15.3"
}

# --- Domain variables (component parameters and intent.yaml parameterDefaults) ---

variable "baseDomain" {
  type        = string
  default     = "fruit.work"
  description = "The zone the hostnames live in. It already exists on the connected Cloudflare account."
}

variable "zoneMode" {
  type        = string
  default     = "existing"
  description = "Zone management mode: 'existing' adopts the zone, 'managed' creates it."
  validation {
    condition     = contains(["existing", "managed"], var.zoneMode)
    error_message = "zoneMode must be 'existing' or 'managed'."
  }
}

# One hostname per surface, set per environment in intent.yaml
# (environments.<env>.parameterDefaults.terraform.*). Never given a default in
# component.yaml: that would shadow the per-environment value. An empty
# hostname attaches nothing, so dev (which never applies) leaves them all empty.
# All are single-level subdomains of the zone, so free Universal SSL covers them.
variable "SITE_DOMAIN" {
  type        = string
  default     = ""
  description = "The marketing site (fruit.work / stage.fruit.work)."
}

variable "CONSOLE_DOMAIN" {
  type        = string
  default     = ""
  description = "The console (app.fruit.work / stage-app.fruit.work)."
}

variable "API_DOMAIN" {
  type        = string
  default     = ""
  description = "The API edge and MCP (api.fruit.work / stage-api.fruit.work)."
}

variable "PDF_DOMAIN" {
  type        = string
  default     = ""
  description = "Fruit PDF's web app, deployed from fruitwork/fruit-pdf (pdf.fruit.work / stage-pdf.fruit.work)."
}

# --- Locals ---

locals {
  # hostname => the Worker that serves it in this environment.
  wanted = {
    (var.SITE_DOMAIN)    = "fruit-core-site-${var.environment}"
    (var.CONSOLE_DOMAIN) = "fruit-core-web-console-next-${var.environment}"
    (var.API_DOMAIN)     = "fruit-core-api-edge-${var.environment}"
    (var.PDF_DOMAIN)     = "fruit-pdf-web-${var.environment}"
  }
  domains = { for host, service in local.wanted : host => service if host != "" }
}

# --- Zone lookup (existing mode) ---

data "cloudflare_zone" "existing" {
  count = var.zoneMode == "existing" ? 1 : 0
  name  = var.baseDomain
}

# --- Zone creation (managed mode) ---

resource "cloudflare_zone" "managed" {
  count      = var.zoneMode == "managed" ? 1 : 0
  account_id = var.cloudflare_account_id
  zone       = var.baseDomain
  plan       = "free"
}

locals {
  zone_id     = var.zoneMode == "existing" ? data.cloudflare_zone.existing[0].id : cloudflare_zone.managed[0].id
  zone_status = var.zoneMode == "existing" ? data.cloudflare_zone.existing[0].status : cloudflare_zone.managed[0].status
}

# --- Workers Custom Domains ---
#
# A custom domain makes Cloudflare create and own the proxied DNS record and
# the certificate for the hostname, and send its traffic to the Worker. It
# fails if a DNS record of another kind already holds the hostname: delete
# that record first. The state is this workspace's own and started empty, so
# nothing is imported.

resource "cloudflare_workers_domain" "this" {
  for_each = local.domains

  account_id  = var.cloudflare_account_id
  zone_id     = local.zone_id
  hostname    = each.key
  service     = each.value
  environment = "production"
}

# --- Outputs (non-secret) ---

output "zone_id" {
  description = "Cloudflare zone ID"
  value       = local.zone_id
}

output "zone_name" {
  description = "Cloudflare zone name"
  value       = var.baseDomain
}

output "zone_status" {
  description = "Cloudflare zone activation status"
  value       = local.zone_status
}

output "custom_domains" {
  description = "hostname => Worker service attached in this environment"
  value       = local.domains
}
