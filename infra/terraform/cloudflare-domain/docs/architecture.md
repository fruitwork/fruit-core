# cloudflare-domain — architecture

A `terraform` component rooted at `infra/terraform/cloudflare-domain/terraform`.

- **State** lives in the platform's HTTP state backend (run-token auth) —
  no local state, no cloud-vendor state buckets.
- **One custom domain per hostname** (`cloudflare_workers_domain.this`),
  keyed by hostname; the hostnames come from intent.yaml per environment.
- **Credentials**: the exception to brokering. Custom domains need zone
  permissions no broker template grants, so the stack reads the static Orun
  secret `CLOUDFLARE_DOMAIN_TOKEN` (README, Credentials). It is resolved
  into the job's environment and never passes through Terraform variables.
- **No outputs are published as secrets**: the workers carry their own
  hostnames in their wrangler config.
