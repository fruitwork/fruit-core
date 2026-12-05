# cloudflare-domain

Attaches the `fruit.work` hostnames to each environment's Workers as
Cloudflare Workers Custom Domains. The zone already exists on the connected
Cloudflare account (`zoneMode: existing`), so the stack looks it up and never
creates or deletes it.

## Hostnames

Set per environment in `intent.yaml`
(`environments.<env>.parameterDefaults.terraform`), exported to Terraform as
`TF_VAR_<key>`. All are single-level subdomains, so free Universal SSL covers
them (design.md, Hostnames).

| Variable | Worker | stage | prod |
|---|---|---|---|
| `SITE_DOMAIN` | `fruit-core-site-<env>` | `stage.fruit.work` | `fruit.work` |
| `CONSOLE_DOMAIN` | `fruit-core-web-console-next-<env>` | `stage-app.fruit.work` | `app.fruit.work` |
| `API_DOMAIN` | `fruit-core-api-edge-<env>` (edge and MCP) | `stage-api.fruit.work` | `api.fruit.work` |
| `PDF_DOMAIN` | `fruit-pdf-web-<env>` (deployed from fruitwork/fruit-pdf) | `stage-pdf.fruit.work` | `pdf.fruit.work` |

An empty value attaches nothing; dev leaves them all empty. The workers read
the same hostnames from their own config: api-edge's CORS
(`CONSOLE_CUSTOM_DOMAIN`, `PDF_CUSTOM_DOMAIN`), identity-worker's
`OAUTH_ALLOWED_CONSOLE_ORIGINS` and billing-worker's `POLAR_SUCCESS_URL`.

## Resources

| Resource | What it is |
|---|---|
| `data.cloudflare_zone.existing` | the `fruit.work` zone (`zoneMode: existing`) |
| `cloudflare_zone.managed` | only with `zoneMode: managed`: creates the zone |
| `cloudflare_workers_domain.this["<hostname>"]` | one custom domain per hostname. Cloudflare owns its proxied DNS record and certificate |

State is this workspace's own (platform HTTP backend) and started empty.

## Credentials

No broker template can attach a custom domain: `dns-edit` is DNS Write only,
and `workers-deploy` has no zone permission. The stack therefore reads
`CLOUDFLARE_DOMAIN_TOKEN`, a static Orun secret a person creates from a
Cloudflare API token scoped to:

- **Zone** `fruit.work`: Zone Read, DNS Edit, Workers Routes Edit
- **Account** (the `fruitwork` account): Workers Scripts Edit

Store it on the project rung so stage and prod inherit it. The command
prompts for the value; never put it on the command line or in a chat:

```bash
orun secrets set CLOUDFLARE_DOMAIN_TOKEN --workspace ws_M2C17MFJ --project
```

Until it exists the component subscribes to no environment (a `secret://`
that does not resolve fails every plan). Then the `subscribe` block in
`component.yaml` is restored: stage first, prod once stage serves.

## Verify

1. The stage plan lists four `cloudflare_workers_domain.this` to add; the apply on `main` is green.
2. `curl -sI https://stage-app.fruit.work/` answers from the console, `https://stage-api.fruit.work/health` from the edge, `https://stage.fruit.work/` from the site, and `https://stage-pdf.fruit.work/` from Fruit PDF.
3. Cloudflare dashboard → Workers → each Worker → Settings → Domains shows the hostname as active.

## Common failures

- **"Hostname already has externally managed DNS records"**: a DNS record already holds the hostname. Delete it, and the next apply attaches the domain.
- **`Authentication error (10000)`**: the lane resolved a token without zone permission. Check that `CLOUDFLARE_DOMAIN_TOKEN` has the grants above.
- **"no zone found"**: the zone is not on the connected account.
- **Worker not found**: the Worker it names has not been deployed in that environment yet. Fruit PDF's `fruit-pdf-web-<env>` comes from fruitwork/fruit-pdf.
