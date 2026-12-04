#!/usr/bin/env node
// Move map: every file Pagewell tracks at PAGEWELL_REF, where it goes in the
// Fruit.work split (fruit-core | fruit-pdf | both-template | drop), its new
// path, the rename rules applied, the milestone that moves it, and its status.
//
//   node tools/move-map/generate.ts --source <pagewell clone> --ref <sha> \
//     --out-md <MOVE-MAP.md> --out-json <move-map.json> [--status <move-map.json>]
//
// Rules are ordered; the first match wins. A status file (a previous
// move-map.json) carries each row's status forward, so regenerating never
// loses `moved` / `verified`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

type Dest = "core" | "pdf" | "both-template" | "drop";
type Status = "planned" | "moved" | "verified";
interface Rule {
  re: RegExp;
  dest: Dest;
  to: (p: string) => string;
  milestone: string;
  note?: string;
}
interface Row {
  path: string;
  dest: Dest;
  newPath: string;
  renames: string[];
  milestone: string;
  status: Status;
  note?: string;
}

const same = (p: string) => p;
const swap = (from: string, to: string) => (p: string) => p.replace(from, to);

// Cirrus platform workers and their test packages: core, behaviour unchanged.
const PLATFORM =
  "admin|api-edge|billing|config|events|identity|integrations|membership|metering|notifications|policy|projects|webhooks";
// PDF-only migrations (envelopes and friends) move to fruit-pdf's own database.
const PDF_MIGRATIONS = /^packages\/db\/src\/migrations\/(250_sign_core|251_sign_sender|301_sign_otp_limits)\//;
// The PDF-specific part of pdf-jobs-worker: the runner host and the image pin.
const PDF_JOBS_FILES = /^apps\/pdf-jobs-worker\/(runner\/|scripts\/push-runner-image\.mjs|src\/(pdf-runner|execute)\.ts)/;

export const RULES: Rule[] = [
  // --- drop -----------------------------------------------------------------
  { re: /^ai\/context\//, dest: "drop", to: same, milestone: "FC0", note: "facts move into the new ledgers; the deployment manifest is regenerated per repo" },
  { re: /^\.rebrand\//, dest: "drop", to: same, milestone: "FC0", note: "bootstrap rebrand values of Pagewell's own build" },
  { re: /^tasks\/PW-\d+\.TaskContract\.yaml$/, dest: "drop", to: same, milestone: "FP0", note: "history; kept under fruit-pdf specs/epics/fruit-pdf-app/inherited/ via the epic copy" },

  // --- fruit-pdf ------------------------------------------------------------
  { re: /^vendor\//, dest: "pdf", to: same, milestone: "FP1", note: "git subtree add --squash at PDFCRAFT_REF, then P1/P2 re-applied" },
  { re: /^crates\/pagewell-web-bridge\//, dest: "pdf", to: swap("crates/pagewell-web-bridge/", "crates/fruit-pdf-bridge/"), milestone: "FP1", note: "implements the fruit-host trait" },
  { re: /^(Cargo\.toml|Cargo\.lock|rust-toolchain\.toml|rustfmt\.toml|\.cargo\/)/, dest: "pdf", to: same, milestone: "FP1", note: "fruit-core keeps its own small Rust workspace for the fruit-host crate (FC2)" },
  { re: /^containers\/pdf-runner\//, dest: "pdf", to: same, milestone: "FP2", note: "image recipe unchanged" },
  { re: /^apps\/editor-web\//, dest: "pdf", to: swap("apps/editor-web/", "apps/pdf-web/"), milestone: "FP2" },
  { re: /^tests\/editor-e2e\//, dest: "pdf", to: swap("tests/editor-e2e/", "tests/pdf-web-e2e/"), milestone: "FP2" },
  { re: /^apps\/sign-worker\//, dest: "pdf", to: swap("apps/sign-worker/", "apps/pdf-app-worker/"), milestone: "FP4", note: "becomes the sign module of pdf-app-worker" },
  { re: /^tests\/sign-worker\//, dest: "pdf", to: swap("tests/sign-worker/", "tests/pdf-app-worker/"), milestone: "FP4" },
  { re: PDF_JOBS_FILES, dest: "pdf", to: swap("apps/pdf-jobs-worker/", "apps/pdf-runner-worker/"), milestone: "FP3", note: "split: PdfRunner Container host and ops catalog" },
  { re: PDF_MIGRATIONS, dest: "pdf", to: swap("packages/db/src/migrations/", "packages/pdf-db/src/migrations/"), milestone: "FP4", note: "envelope tables move to the pdf D1" },
  // The e-sign module's pieces inside shared packages (contracts, db, sdk) and the console's tests of
  // the pages that move: envelopes leave core (design 1.1), so they go with sign-worker.
  { re: /^packages\/db\/src\/sign\//, dest: "pdf", to: swap("packages/db/src/sign/", "packages/pdf-db/src/sign/"), milestone: "FP4", note: "envelope repository moves to the pdf D1 package" },
  { re: /^tests\/db\/src\/sign\.test\.ts$/, dest: "pdf", to: () => "tests/pdf-db/src/sign.test.ts", milestone: "FP4" },
  { re: /^packages\/contracts\/src\/sign\.ts$/, dest: "pdf", to: () => "apps/pdf-app-worker/src/sign/contracts.ts", milestone: "FP4", note: "envelope wire types are the app's, not @fruit/contracts'" },
  { re: /^packages\/sdk\/src\/(sign\.ts|__tests__\/sign\.test\.ts)$/, dest: "pdf", to: (p) => p.replace("packages/sdk/src/", "apps/pdf-web/src/pages-app/sdk/"), milestone: "FP6", note: "the signing client goes with the envelope pages" },
  { re: /^apps\/site\/pages\/docs\/e-signatures\.html$/, dest: "pdf", to: () => "apps/pdf-web/site/docs/e-signatures.html", milestone: "FP6", note: "the PDF app's help; the suite site links app pages from manifests (FC9)" },
  { re: /^tests\/mcp-worker\/src\/engine-tools\.test\.ts$/, dest: "pdf", to: () => "tests/pdf-runner-worker/src/engine-tools.test.ts", milestone: "FP3", note: "checks the PdfCraft catalog against the runner's list; core's catalog comes from the registry" },
  { re: /^tests\/web-console-next\/src\/(sign|jobs)\.test\.ts$/, dest: "pdf", to: (p) => p.replace("tests/web-console-next/src/", "tests/pdf-web/src/pages-app/"), milestone: "FP6", note: "tests of the console pages that move" },
  { re: /^(apps\/api-edge\/src\/sign-facade\.ts|tests\/api-edge\/src\/sign-facade\.test\.ts)$/, dest: "drop", to: same, milestone: "FC1", note: "replaced by the generic /v1/apps/pdf/* proxy (FC3); signer rate limits move with sign-worker" },
  { re: /^tooling\/engine-tools\//, dest: "pdf", to: same, milestone: "FP3" },
  { re: /^specs\/epics\/pagewell-pdf-workspace\//, dest: "pdf", to: swap("specs/epics/pagewell-pdf-workspace/", "specs/epics/fruit-pdf-app/inherited/"), milestone: "FP0", note: "history; live status in the new epics" },
  { re: /^tooling\/e2e\/(jobs-stage|runner-cold-stage|mcp-jobs-stage|sign-stage)\.mjs$/, dest: "pdf", to: same, milestone: "FP7", note: "retargeted through core's edge and MCP gateway" },
  { re: /^apps\/web-console-next\/src\/(app\/\(app\)\/orgs\/\[orgSlug\]\/envelopes\/|components\/sign\/|components\/drive\/(request-signatures|run-tool)\.tsx|lib\/(sign|jobs)\.ts)/, dest: "pdf", to: (p) => p.replace("apps/web-console-next/src/", "apps/pdf-web/src/pages-app/"), milestone: "FP6", note: "console page moves to an app page on pdf.fruit.work (5.4)" },
  { re: /^\.github\/workflows\/(rust|pdf-runner|editor-e2e)\.yml$/, dest: "pdf", to: same, milestone: "FP1" },
  { re: /^(ATTRIBUTION\.md)$/, dest: "pdf", to: same, milestone: "FP0", note: "PdfCraft fonts under SIL OFL, unchanged" },

  // --- fruit-core -----------------------------------------------------------
  { re: new RegExp(`^(apps|tests)\\/(${PLATFORM})(-worker)?\\/`), dest: "core", to: same, milestone: "FC1", note: "Cirrus platform; behaviour unchanged" },
  { re: /^(apps|tests)\/files-worker\//, dest: "core", to: same, milestone: "FC1", note: "+ file-type registry in FC3" },
  { re: /^(apps|tests)\/review-worker\//, dest: "core", to: same, milestone: "FC1", note: "+ live-session relay in FC7" },
  { re: /^(apps|tests)\/ai-worker\//, dest: "core", to: same, milestone: "FC1", note: "agent catalog from the registry (FC3/FC5)" },
  { re: /^(apps|tests)\/mcp-worker\//, dest: "core", to: same, milestone: "FC1", note: "becomes the multi-app gateway in FC5" },
  { re: /^(apps|tests)\/pdf-jobs-worker\//, dest: "core", to: (p) => p.replace("pdf-jobs-worker/", "jobs-worker/"), milestone: "FC4", note: "split: generic job DOs, alarms, retries, warm runner, upload keys" },
  { re: /^(apps|tests)\/web-console-next\//, dest: "core", to: same, milestone: "FC1" },
  { re: /^apps\/site\//, dest: "core", to: same, milestone: "FC1", note: "becomes the fruit.work site (FC9)" },
  { re: /^(packages|tests)\/(db|contracts|sdk|shared|policy-engine|notifications-client|webhook-verifier|testing|cli)\//, dest: "core", to: same, milestone: "FC1", note: "contracts + sdk published as tarballs in FC2" },
  { re: /^tooling\/e2e\//, dest: "core", to: same, milestone: "FC1" },
  { re: /^\.github\/workflows\/(prod-smoke)\.yml$/, dest: "core", to: same, milestone: "FC10" },

  // --- both -----------------------------------------------------------------
  { re: /^tooling\/(brand-check|eslint|tsconfig|deploy|wire)\//, dest: "both-template", to: same, milestone: "FC1", note: "copied to both; brand-check also forbids 'Pagewell'" },
  { re: /^\.github\/workflows\/(brand-check|ci)\.yml$/, dest: "both-template", to: same, milestone: "FC1", note: "each repo keeps its bootstrap's CI; Pagewell's additions ported" },
  { re: /^infra\//, dest: "both-template", to: same, milestone: "FC1", note: "bootstrap wiring kept; R2, Containers lane, deployTokenEnv ported to the right repo" },
  { re: /^(intent\.yaml|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|\.gitignore)$/, dest: "both-template", to: same, milestone: "FC1", note: "bootstrap's version kept; additions reconciled (RECONCILE.md)" },
  { re: /^(LICENSE|NOTICE|THIRD_PARTY_NOTICES\.md|SECURITY\.md|CONTRIBUTING\.md|README\.md|AGENTS\.md)$/, dest: "both-template", to: same, milestone: "FC0", note: "rewritten per repo with lineage (FC-2 / FP-2)" },
  { re: /^vendor\/UPSTREAM-PATCHES\.md$/, dest: "pdf", to: same, milestone: "FP1" },
  { re: /^(apps|packages|tests)\/\.gitkeep$/, dest: "both-template", to: same, milestone: "FC1", note: "bootstrap layout" },
];

export const RENAMES: Array<[RegExp, string, string]> = [
  [/pagewell-web-bridge/g, "fruit-pdf-bridge", "crate"],
  [/pagewell/g, "fruit-core|fruit-pdf", "worker/script/binding names"],
  [/Pagewell/g, "Fruit.work|PDF_APP_NAME", "product surfaces"],
  [/ws_52SNF622/g, "<ws_FRUIT_*>", "workspace id"],
  [/openproduct-6ny98czp/g, "openproduct-k3vfwcch", "account"],
  [/vijayakrishnan12994\.workers\.dev/g, "<subdomain>.workers.dev", "workers.dev subdomain"],
  [/pagewell\.app/g, "fruit.work", "domain"],
  [/\bpwe_/g, "fwa_", "editor/app token prefix"],
];

function renamesFor(path: string, newPath: string): string[] {
  const out: string[] = [];
  if (newPath !== path) out.push("path");
  for (const [re, , label] of RENAMES) {
    re.lastIndex = 0;
    if (re.test(path)) out.push(label);
  }
  return out;
}

export function classify(path: string): Omit<Row, "status"> {
  for (const r of RULES) {
    if (r.re.test(path)) {
      const newPath = r.to(path);
      return { path, dest: r.dest, newPath, renames: renamesFor(path, newPath), milestone: r.milestone, note: r.note };
    }
  }
  return { path, dest: "core", newPath: path, renames: [], milestone: "FC1", note: "UNMATCHED — review" };
}

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`--${name} is required`);
}

function main() {
  const source = arg("source");
  const ref = arg("ref");
  const outMd = arg("out-md");
  const outJson = arg("out-json");
  const statusFile = arg("status", "");
  const prior = new Map<string, Status>();
  if (statusFile && existsSync(statusFile)) {
    for (const r of JSON.parse(readFileSync(statusFile, "utf8")).rows as Row[]) prior.set(r.path, r.status);
  }
  const files = execFileSync("git", ["-C", source, "ls-tree", "-r", "--name-only", ref], { maxBuffer: 64 << 20 })
    .toString().trim().split("\n");
  const rows: Row[] = files.map((p) => ({ ...classify(p), status: prior.get(p) ?? "planned" }));
  const count = (d: Dest) => rows.filter((r) => r.dest === d).length;
  const unmatched = rows.filter((r) => r.note?.startsWith("UNMATCHED"));
  writeFileSync(outJson, JSON.stringify({ source: "vijayakrishnans/pagewell", ref, generated: new Date().toISOString(), total: rows.length, rows }, null, 1) + "\n");

  const esc = (s: string) => s.replace(/\|/g, "\\|");
  // vendor/pdfcraft is one subtree; list it as a single summarised row in the
  // markdown (every file is still in the JSON) so the table stays readable.
  const vendor = rows.filter((r) => r.path.startsWith("vendor/pdfcraft/"));
  const listed = rows.filter((r) => !r.path.startsWith("vendor/pdfcraft/"));
  const lines = [
    "# Move map — Pagewell → Fruit.work",
    "",
    `Generated by \`tools/move-map/generate.ts\` (fruit-core) from \`vijayakrishnans/pagewell@${ref}\`. Do not hand-edit rows; change the rules and regenerate. Status carries forward from \`move-map.json\`.`,
    "",
    `**${rows.length} tracked files** — core ${count("core")} · pdf ${count("pdf")} · both-template ${count("both-template")} · drop ${count("drop")} · unmatched ${unmatched.length}.`,
    "",
    "Rename rules (applied by script, then reviewed): " + RENAMES.map(([re, to, l]) => `\`${re.source}\` → \`${to}\` (${l})`).join("; ") + ". No other id prefixes change.",
    "",
    "| Path | Goes to | New path | Renames | Milestone | Status | Note |",
    "|---|---|---|---|---|---|---|",
    `| \`vendor/pdfcraft/**\` (${vendor.length} files) | pdf | \`vendor/pdfcraft/**\` | — | FP1 | ${vendor.every((r) => r.status === vendor[0]?.status) ? vendor[0]?.status : "mixed"} | squashed subtree at PDFCRAFT_REF; every file listed in move-map.json |`,
    ...listed.map((r) => `| \`${esc(r.path)}\` | ${r.dest} | ${r.newPath === r.path ? "=" : "`" + esc(r.newPath) + "`"} | ${r.renames.join(", ") || "—"} | ${r.milestone} | ${r.status} | ${esc(r.note ?? "")} |`),
    "",
  ];
  writeFileSync(outMd, lines.join("\n"));
  console.log(`rows=${rows.length} core=${count("core")} pdf=${count("pdf")} both=${count("both-template")} drop=${count("drop")} unmatched=${unmatched.length}`);
  for (const u of unmatched) console.log(`UNMATCHED ${u.path}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
