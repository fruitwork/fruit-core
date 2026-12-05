#!/usr/bin/env node
// Install the three contract tarballs into a fresh project, check each against
// SHA256SUMS and the integrity npm records, and type-check a consumer.
//
//   node tooling/release/consumer-check.mjs --from <dir-or-release-url> --version 0.1.0
//
// --from is a local directory (PR runs: the tarballs just packed) or the
// release's download base URL (tag runs). Either way the tarballs are installed
// by URL/path, and the integrity npm writes to the lockfile must equal the
// sha512 of the bytes SHA256SUMS vouches for.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  if (i < 0) throw new Error(`missing --${n}`);
  return process.argv[i + 1];
};
const from = arg("from");
const version = arg("version");
const remote = /^https:\/\//.test(from);
const names = ["contracts", "sdk", "app-sdk"];
const file = (n) => `fruit-${n}-${version}.tgz`;

async function bytes(name) {
  if (!remote) return readFileSync(join(resolve(from), name));
  const res = await fetch(`${from.replace(/\/$/, "")}/${name}`, { redirect: "follow" });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const sums = Object.fromEntries(
  (await bytes("SHA256SUMS"))
    .toString("utf8")
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+\*?/))
    .map(([h, f]) => [f, h]),
);

const dir = mkdtempSync(join(tmpdir(), "fruit-consumer-"));
const deps = {};
const integrity = {};
for (const n of names) {
  const f = file(n);
  const b = await bytes(f);
  const sha256 = createHash("sha256").update(b).digest("hex");
  if (sums[f] !== sha256) throw new Error(`${f}: sha256 ${sha256} does not match SHA256SUMS (${sums[f] ?? "missing"})`);
  integrity[`@fruit/${n}`] = `sha512-${createHash("sha512").update(b).digest("base64")}`;
  deps[`@fruit/${n}`] = remote ? `${from.replace(/\/$/, "")}/${f}` : `file:${join(resolve(from), f)}`;
  console.log(`✓ ${f} matches SHA256SUMS`);
}

writeFileSync(
  join(dir, "package.json"),
  JSON.stringify({ name: "fruit-consumer", private: true, type: "module", dependencies: deps, devDependencies: { typescript: "5.8.3" } }, null, 2),
);
const here = new URL("./consumer/", import.meta.url).pathname;
cpSync(join(here, "consumer.ts"), join(dir, "consumer.ts"));
cpSync(join(here, "tsconfig.json"), join(dir, "tsconfig.json"));

execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit" });
const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
for (const n of names) {
  const got = lock.packages?.[`node_modules/@fruit/${n}`]?.integrity;
  if (got !== integrity[`@fruit/${n}`]) throw new Error(`@fruit/${n}: lockfile integrity ${got} ≠ ${integrity[`@fruit/${n}`]}`);
  console.log(`✓ @fruit/${n} installed with integrity ${got.slice(0, 22)}…`);
}
execFileSync("npx", ["tsc", "-p", "."], { cwd: dir, stdio: "inherit" });
console.log("✓ consumer type-checks against all three packages");
