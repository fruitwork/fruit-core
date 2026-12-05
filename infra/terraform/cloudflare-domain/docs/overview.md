# cloudflare-domain

Attaches the fruit.work hostnames (site, console, API, Fruit PDF) to each environment's Workers as Cloudflare custom domains.

Terraform-managed infrastructure for fruit-core, per environment (`stage`, `prod`; `dev` is verify-only and attaches nothing).

## Depends on

- **web-console-next** — the console
- **site** — the public site
- **api-edge** — the API edge and MCP

## Depended on by

- (none)
