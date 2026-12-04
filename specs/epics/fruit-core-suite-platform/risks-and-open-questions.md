# fruit-core-suite-platform — risks and open questions

Each entry is a letter, a title, and a state: **RISK** (open, with a mitigation), **RESOLVED**, **ACCEPTED**, **SETTLED**. Pagewell's own risks (PW-A…PW-M) that remain open and concern core are re-homed at the end; fruit-pdf's file holds the rest.

## FC-A — Service bindings across separately deployed scripts (RISK, mitigated)

Binding names must exist per environment before a deploy that references them. A core deploy naming a missing app worker would fail at upload. Mitigation: a deploy-time check fails a fruit-core deploy that names a missing app binding, and the registry marks that app `unavailable` rather than breaking core's own routes.

## FC-B — Contract drift between repos (RISK, mitigated)

Released tarballs only (`contracts-v*`), contract tests against core **stage** in fruit-pdf's CI, semver. A breaking change needs a major bump plus a paired fruit-pdf PR. fruit-pdf never points at an unreleased core commit.

## FC-C — Losing Pagewell fixes in the split (RISK, mitigated)

The move map (every file, with its milestone and status) plus the parity gate (FP7: every Pagewell suite at Pagewell's recorded counts) catch this. Every D-numbered departure is read before the file it concerns is moved.

## FC-D — Pagewell's single D1 is split in two (RISK, mitigated)

Joins between envelopes and documents become API calls (fruit-pdf → core files over the app SDK). The envelope admin listing (PW-82) and the evidence chain are re-verified in FP4.

## FC-E — The live session as an attack path (RISK, mitigated)

A tab accepts relayed tools only from the same user's own MCP sessions; destructive tools always confirm in the tab; arguments are validated against the catalog schema before relay; no session crosses users or orgs.

## FC-F — Credits as a new failure mode (RISK, mitigated)

Reserve before work, settle after, release/refund on failure; reservations expire. Browser and session execution are never blocked on credits.

## FC-G — Brand (RISK, mitigated)

No ArtCraft, PdfCraft or Pagewell marks on Fruit surfaces (`tooling/brand-check`, extended to forbid "Pagewell"). Fruit icons must not resemble Apple's marks (no apple or pear silhouettes).

## FC-H — The GitHub App is not installed on the `fruitwork` org (RISK, open)

The account's GitHub connection `fruitadmin` is the Orunbase App on the GitHub user `fruitadmin`; the org `fruitwork` has only the `claude` app. Repo linking, CI's OIDC exchange and `orun/compliance` need the App on the org. Default: the owner installs it (WAITING W1); until then, work that needs no repo proceeds.

## FC-I — The Orunbase MCP connector is a different identity (ACCEPTED)

The session's remote MCP connector is signed in as an account that is not a member of `openproduct-k3vfwcch`. Every Fruit read and write (skills, epics, milestones, tasks, runs) goes through the `orun` CLI signed in as `admin@fruit.work`, and through `orun mcp serve` where an MCP tool is needed.

## FC-J — Baseline tag v28 → v29 (SETTLED)

The registry resolves the requested v28 to v29. Fruit builds on v29; `import/RECONCILE.md` lists every v28→v29 difference that touches an imported file. Revisit if v29 breaks a Pagewell suite.

## FC-K — No data migration (SETTLED)

Fruit is a fresh deployment on a different Cloudflare account; Pagewell's stage and prod data stay where they are, and Pagewell keeps running. Moving users is a deferred BACKLOG item (export/import of orgs, members, documents and versions, threads, spaces; e-sign evidence stays in Pagewell).

## Re-homed from Pagewell

(Filled from Pagewell's open GAPS, BACKLOG and risks at `d0dcc906`; each open row lands in exactly one of the two epics and the move map records which.)

- **PW-D — Comments as a projection** (RISK, mitigated). Carried from Pagewell; text in fruit-pdf `specs/epics/fruit-pdf-app/inherited/risks-and-open-questions.md`.
- **PW-F — D1 limits** (ACCEPTED). Carried from Pagewell; text in fruit-pdf `specs/epics/fruit-pdf-app/inherited/risks-and-open-questions.md`.
- **PW-G — AI safety and prompt injection** (RISK, mitigated). Carried from Pagewell; text in fruit-pdf `specs/epics/fruit-pdf-app/inherited/risks-and-open-questions.md`.
