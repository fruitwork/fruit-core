# cloudflare-domain — runbook

## How it deploys

Merges to `main` converge automatically: CI plans changed components
(`orun plan --changed`) and runs this component's lane via
`orun run --remote-state` with credential-free OIDC auth. The convergence
run is the deployment; the DAG orders this component after everything it
depends on. Failed lanes resume with `gh run rerun --failed`.

## Rollback

Revert the offending commit on `main`; the next convergence applies the
previous desired state. There is no out-of-band mutation to undo — the
repo is the source of truth.

## Verify

See the README's **Verify**: the hostnames answer from their Workers, and
the dashboard shows each custom domain active.

## Common failures

- **"Hostname already has externally managed DNS records"**: delete that
  DNS record; the next apply attaches the domain.
- **`Authentication error (10000)`**: `CLOUDFLARE_DOMAIN_TOKEN` lacks the zone
  grants (Zone Read, DNS Edit, Workers Routes Edit) or Workers Scripts Edit.
- **Every plan fails resolving `CLOUDFLARE_DOMAIN_TOKEN`**: the secret is
  missing. Set it (README, Credentials) before restoring `subscribe`.
