# Re-homed from Pagewell

Every open GAPS and BACKLOG row of Pagewell at `d0dcc906` lands in exactly one of the two Fruit epics. This file holds the ones `fruit-core-suite-platform` owns and schedules; deferred ones are in `BACKLOG.md`. ⚠ marks a Pagewell row that reads open but later work shipped — verify on import and close it here. Rows owned by both repos are homed by target milestone.

| Source | Row | Summary | Pagewell owner | Fruit milestone |
|---|---|---|---|---|
| GAPS | Edit lease (`DocRoom`) ⚠ | Listed open; lease was built in PW-30 (D22) | core | FC7 live session |
| GAPS | Commenter role ⚠ | partial, "PW5"; review shipped since | core | FC7 live session |
| GAPS | Emails actually delivered on stage | blocked: `DEBUG_DELIVERY`, no email provider | core | FC10 prod |
| GAPS | Content search | partial: search by name only (D27) | core | FC5 MCP gateway |
| GAPS | Revocations under D1 read replication ⚠ | Listed open; BACKLOG says PW-101 shipped `first-primary` | core | FC1 import |
| GAPS | Server-to-client stream | differently: JSON answers, no SSE on `GET /mcp` | core | FC5 MCP gateway |
| GAPS | postcss advisory (via Next) | differently: build-time only | core | FC1 import |
| GAPS | Console CSP allows inline scripts ⚠ | partial; BACKLOG says PW-100/PW-111 nonce CSP done | core | FC1 import |
| GAPS | Product domain | open: workers.dev origins (D3) | both | FC6 domain+session |
| GAPS | Cloudflare Containers (and Queues) grant | Containers closed (W4); Queues still not granted | core | FC4 jobs |
| GAPS | Cold start after a rollout ⚠ | measured p50 7.7–8.5 s; PW-99 since added per-org warm runner | core | FC4 jobs |
| GAPS | Signed-in prod smoke | differently: prod has no email; only public surfaces checked | both | FC10 prod |
| GAPS | `orun/compliance` check | blocked: never reports on this repo | both | FC1 import |
| BACKLOG | Waiting#1 | Email provider for stage/prod (invites, signing, review emails) | core | FC10 prod |
| BACKLOG | Waiting#2 | Product domain: console, editor, API, `sign.` subdomain, one cookie domain | both | FC6 domain+session |
| BACKLOG | Waiting#3 | `orun/compliance` check on PRs (user side) | both | FC1 import |
| BACKLOG | Waiting#4 | Move to fruit.work: new GitHub org + Cloudflare account, then paper.fruit.work (owner deciding 2026-12-02) | both | FC1 import |
| BACKLOG | Launch#1 | Paid plans for Pagewell quotas (storage, asks, steps, jobs) + ask-for-more in Billing | core | FC8 credits |
| BACKLOG | Launch#2 | Site: point the product domain at it | core | FC9 site/docs |
| BACKLOG | Launch#3 | Signed-in prod smoke via smoke org + API key CI secret | both | FC10 prod |
