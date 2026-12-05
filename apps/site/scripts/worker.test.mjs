// The site worker's app pages (FC9): rendered from the registry's public listing, every field
// escaped, only https links, and the pages and sitemap still answer when the registry does not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appBody, appCards, appUrls, registry } from "../src/worker.ts";

const PDF = {
  id: "pdf",
  name: "Fruit PDF",
  fruit: { icon: "🍑" },
  status: "available",
  fileTypes: [{ mime: "application/pdf", extensions: ["pdf"], opens: true }],
  routes: { pages: [{ id: "sign", title: "E-signatures", url: "https://example.test/help/sign" }, { id: "x", title: "Bad", url: "javascript:alert(1)" }] },
  executors: ["session"],
  jobs: [{ name: "merge", inputs: { min: 2, max: 20 } }, { name: "ocr", inputs: { min: 1, max: 1 } }],
};
const EVIL = { id: "evil", name: '<img src=x onerror="alert(1)">', fruit: { icon: "<b>" }, status: "unavailable", reason: "<script>", fileTypes: [{ mime: "a/<b>", extensions: ["<i>"], opens: true }] };

const json = (body, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("the registry is read, filtered and sorted by name", async () => {
  const apps = await registry("https://api.test", json({ data: { apps: [PDF, { id: "Bad id", name: "x" }, { id: "abc", name: "Another" }, { id: "nm" }] } }));
  assert.deepEqual(apps.map((a) => a.id), ["abc", "pdf"]);
  assert.equal(await registry("https://api.test", json({}, 500)), null);
  assert.equal(await registry("https://api.test", json({ data: {} })), null);
  assert.equal(await registry("https://api.test", async () => { throw new Error("down"); }), null);
});

test("the apps list links each app's page, and says so when it cannot be read", () => {
  const html = appCards([PDF]);
  assert.match(html, /<a href="\/apps\/pdf\/">Fruit PDF<\/a>/);
  assert.match(html, /Opens \.pdf files/);
  assert.match(appCards(null), /could not be loaded/);
  assert.match(appCards([]), /No apps/);
});

test("an app's page: files, jobs, the agent section and only https help links", () => {
  const html = appBody(PDF);
  assert.match(html, /<h1>🍑 Fruit PDF<\/h1>/);
  assert.match(html, /<code>application\/pdf<\/code>/);
  assert.match(html, /<code>merge<\/code> — up to 20 files/);
  assert.match(html, /<code>ocr<\/code> — one file/);
  assert.match(html, /With an agent/);
  assert.match(html, /href="https:\/\/example\.test\/help\/sign"/);
  assert.doesNotMatch(html, /javascript:/);
});

test("nothing from a manifest reaches the page unescaped", () => {
  for (const html of [appBody(EVIL), appCards([EVIL])]) {
    assert.doesNotMatch(html, /<img|<script|<b>|<i>/);
    assert.doesNotMatch(html, /\son[a-z]+="/);
  }
  assert.match(appBody(EVIL), /unavailable just now/);
});

test("the sitemap lists each app's page", () => {
  assert.equal(appUrls([PDF]), "  <url><loc>__SITE__/apps/pdf/</loc></url>");
  assert.equal(appUrls(null), "");
});
