// Fruit.work's public site (PW11): landing, pricing, help docs, the MCP page and a comparison.
// Static pages built by scripts/build.mjs; this worker fills in the links to the editor, console
// and API of its own environment (from its host name, like the editor does) and adds the
// security headers. The pages carry no script at all.

export interface Env {
  ASSETS: Fetcher;
  /** Overrides for local runs (wrangler dev --var). */
  EDITOR_ORIGIN?: string;
  CONSOLE_ORIGIN?: string;
  API_ORIGIN?: string;
}

const SITE_HOST = /^fruit-core-site-(stage|prod|dev)\.([a-z0-9-]+\.workers\.dev)$/;
const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

export interface Peers {
  editor: string;
  console: string;
  api: string;
}

/** The editor, console and API this site deploy links to. Local runs fall back to stage-like placeholders. */
export function peers(host: string, env: Pick<Env, "EDITOR_ORIGIN" | "CONSOLE_ORIGIN" | "API_ORIGIN">): Peers {
  const m = host.toLowerCase().match(SITE_HOST);
  const pick = (override: string | undefined, service: string, repo = "fruit-core") =>
    override && ORIGIN.test(override) ? override : m ? `https://${repo}-${service}-${m[1]}.${m[2]}` : `https://${repo}-${service}.invalid`;
  // The PDF editor is fruit-pdf's worker (fruit-pdf-web-<env>); the rest are core's.
  return { editor: pick(env.EDITOR_ORIGIN, "web", "fruit-pdf"), console: pick(env.CONSOLE_ORIGIN, "web-console-next"), api: pick(env.API_ORIGIN, "api-edge") };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Fill the build's placeholders: the peers, and __SITE__ (this deploy's own origin, for the
 *  canonical and Open Graph URLs, the sitemap and robots.txt, PW-88). */
export function fill(html: string, p: Peers, site = ""): string {
  return html
    .replaceAll("__EDITOR__", escapeHtml(p.editor))
    .replaceAll("__CONSOLE__", escapeHtml(p.console))
    .replaceAll("__API__", escapeHtml(p.api))
    .replaceAll("__SITE__", escapeHtml(site));
}

/** The responses that carry placeholders: pages, the sitemap, robots.txt. */
const FILLED = /^(text\/html|application\/xml|text\/xml|text\/plain)\b/;

export const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

// The apps (FC9): /apps/ lists what the registry has, and /apps/<id>/ is each app's page, both
// rendered here from the registry's public listing (GET /v1/apps), so a newly registered app has
// its page without a site deploy. Only the fields below are read, every one is escaped, and a
// URL is linked only when it is https. The built pages carry markers this replaces.

export interface PublicApp {
  id: string;
  name: string;
  fruit?: { icon?: string };
  status?: string;
  reason?: string | null;
  fileTypes?: { mime?: string; extensions?: string[]; opens?: boolean }[];
  routes?: { pages?: { id?: string; title?: string; url?: string }[] };
  executors?: string[];
  jobs?: { name?: string; inputs?: { min?: number; max?: number } }[];
}

const APP_ID = /^[a-z][a-z0-9-]{1,30}$/;
const APP_PAGE = /^\/apps\/([a-z][a-z0-9-]{1,30})\/?$/;
const APPS_MARKER = "<!-- apps -->";
const APP_MARKER = "<!-- app -->";
const REGISTRY_TTL_S = 300;

const httpsUrl = (u: unknown): string | null => {
  if (typeof u !== "string") return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

/** The apps the registry lists, sorted by name; null when it cannot be read. */
export async function registry(api: string, fetcher: typeof fetch = fetch): Promise<PublicApp[] | null> {
  try {
    const res = await fetcher(`${api}/v1/apps`, { headers: { accept: "application/json" }, cf: { cacheTtl: REGISTRY_TTL_S } } as RequestInit);
    if (!res.ok) return null;
    const apps = ((await res.json()) as { data?: { apps?: unknown } }).data?.apps;
    if (!Array.isArray(apps)) return null;
    return (apps as PublicApp[])
      .filter((a) => a && typeof a.id === "string" && APP_ID.test(a.id) && typeof a.name === "string")
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return null;
  }
}

const icon = (a: PublicApp) => (typeof a.fruit?.icon === "string" && a.fruit.icon.length <= 8 ? `${escapeHtml(a.fruit.icon)} ` : "");
const opens = (a: PublicApp) =>
  (a.fileTypes ?? []).filter((t) => t.opens).flatMap((t) => (t.extensions ?? []).filter((e) => typeof e === "string").map((e) => `.${e}`));

function statusTag(a: PublicApp): string {
  return a.status && a.status !== "available" ? ` <span class="tag">${escapeHtml(a.status === "unavailable" ? "unavailable just now" : a.status)}</span>` : "";
}

/** The cards on /apps/. */
export function appCards(apps: PublicApp[] | null): string {
  if (apps === null) return `<p>The list of apps could not be loaded just now. Try again in a minute.</p>`;
  if (apps.length === 0) return `<p>No apps are available yet.</p>`;
  const cards = apps.map((a) => {
    const files = opens(a);
    const what = files.length ? `Opens ${escapeHtml(files.join(", "))} files from your drive.` : "Works with the documents in your drive.";
    return `<div class="card"><h3>${icon(a)}<a href="/apps/${a.id}/">${escapeHtml(a.name)}</a>${statusTag(a)}</h3><p>${what}</p></div>`;
  });
  return `<div class="grid">${cards.join("")}</div>`;
}

/** The body of /apps/<id>/. */
export function appBody(a: PublicApp): string {
  const files = (a.fileTypes ?? []).filter((t) => typeof t.mime === "string");
  const jobs = (a.jobs ?? []).filter((j) => typeof j.name === "string");
  const pages = (a.routes?.pages ?? []).map((p) => ({ title: typeof p.title === "string" ? p.title : "", url: httpsUrl(p.url) })).filter((p) => p.title && p.url);
  const parts = [`<h1>${icon(a)}${escapeHtml(a.name)}${statusTag(a)}</h1>`];
  parts.push(`<p class="lead">An app in Fruit.work. It works on the files in your organization's drive, shares its sign-in, sharing and audit log, and is paid for from the organization's credits.</p>`);
  if (a.status && a.status !== "available") parts.push(`<p>${escapeHtml(a.reason ?? "This app is not available just now.")}</p>`);
  if (files.length) {
    const rows = files.map((t) => `<tr><td>${escapeHtml((t.extensions ?? []).map((e) => `.${e}`).join(", ") || "—")}</td><td><code>${escapeHtml(t.mime!)}</code></td><td>${t.opens ? "Opens" : "Previews"}</td></tr>`);
    parts.push(`<h2>Files</h2><table><thead><tr><th scope="col">Extension</th><th scope="col">Type</th><th scope="col">In the drive</th></tr></thead><tbody>${rows.join("")}</tbody></table>`);
  }
  if (jobs.length) {
    const items = jobs.map((j) => {
      const n = j.inputs && typeof j.inputs.max === "number" ? (j.inputs.max > 1 ? ` — up to ${j.inputs.max} files` : " — one file") : "";
      return `<li><code>${escapeHtml(j.name!)}</code>${escapeHtml(n)}</li>`;
    });
    parts.push(`<h2>Jobs</h2><p>Work the app runs on Fruit.work's servers, from the drive, the console or an agent. Each job's credits are shown under <strong>Usage</strong>.</p><ul>${items.join("")}</ul>`);
  }
  if ((a.executors ?? []).includes("session")) parts.push(`<h2>With an agent</h2><p>While the app is open in a browser tab, an agent connected over <a href="/mcp/">MCP</a> can work in it with you: each step shows in the tab, and anything it cannot undo asks you first.</p>`);
  if (pages.length) parts.push(`<h2>Help</h2><ul>${pages.map((p) => `<li><a href="${escapeHtml(p.url!)}">${escapeHtml(p.title)}</a></li>`).join("")}</ul>`);
  parts.push(`<p><a class="button primary" href="__CONSOLE__/login">Open Fruit.work</a> <a class="button" href="/apps/">All apps</a></p>`);
  return parts.join("\n");
}

/** The app pages, for the sitemap. */
export function appUrls(apps: PublicApp[] | null): string {
  return (apps ?? []).map((a) => `  <url><loc>__SITE__/apps/${a.id}/</loc></url>`).join("\n");
}

/** A built page by path; a path with no page gets the 404 page, with its 404. */
async function page(env: Env, request: Request, path: string, status?: number): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, request.url), { method: "GET" }));
  return status ? new Response(res.body, { status, headers: res.headers }) : res;
}

const NOT_FOUND = "/apps/_none/";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true }, { headers: SECURITY_HEADERS });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD", ...SECURITY_HEADERS } });

    const p = peers(url.host, env);
    // The template behind /apps/<id>/ is not a page of its own.
    if (url.pathname.startsWith("/apps/_")) return finish(await page(env, request, NOT_FOUND), request, p, url.origin);
    const appId = url.pathname.match(APP_PAGE)?.[1];
    if (appId) {
      const apps = await registry(p.api);
      const app = apps?.find((a) => a.id === appId);
      if (apps && !app) return finish(await page(env, request, NOT_FOUND), request, p, url.origin);
      const tpl = await page(env, request, "/apps/_app/", apps ? undefined : 503);
      const body = app ? appBody(app) : `<h1>Apps</h1><p>This app's page could not be loaded just now. Try again in a minute.</p>`;
      const name = app ? app.name : "Apps";
      return finish(tpl, request, p, url.origin, (h) => h.replaceAll("__APP_NAME__", escapeHtml(name)).replaceAll("__APP_ID__", appId).replace(APP_MARKER, body));
    }
    const asset = await env.ASSETS.fetch(request);
    if (url.pathname === "/apps/" || url.pathname === "/apps") {
      const apps = await registry(p.api);
      return finish(asset, request, p, url.origin, (h) => h.replace(APPS_MARKER, appCards(apps)));
    }
    if (url.pathname === "/sitemap.xml") {
      const apps = await registry(p.api);
      return finish(asset, request, p, url.origin, (h) => h.replace("</urlset>", `${appUrls(apps)}\n</urlset>`.replace(/^\n/, "")));
    }
    return finish(asset, request, p, url.origin);
  },
};

async function finish(asset: Response, request: Request, p: Peers, origin: string, transform?: (html: string) => string): Promise<Response> {
  const headers = new Headers(asset.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (!FILLED.test(headers.get("content-type") ?? "") || request.method === "HEAD" || !asset.body) {
    return new Response(asset.body, { status: asset.status, headers });
  }
  const raw = await asset.text();
  const html = fill(transform ? transform(raw) : raw, p, origin);
  headers.delete("content-length");
  headers.delete("etag");
  headers.set("cache-control", "public, max-age=300");
  return new Response(html, { status: asset.status, headers });
}
