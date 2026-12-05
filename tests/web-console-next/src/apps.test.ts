// The app registry in the console (FC3): what the launcher, the nav and Open with show.
import { appEditorHref, appNavEntries, isExternalHref, openWithApps, visibleApps } from "@web-console-next/lib/apps";
import { buildNavSections } from "@web-console-next/components/shell/nav-items";
import type { PublicApp, PublicOrgApp } from "@fruit/contracts/apps";

const app = (id: string, over: Partial<PublicApp> = {}): PublicApp => ({
  id,
  name: id === "pdf" ? "Fruit PDF" : "Sample",
  fruit: { icon: id === "pdf" ? "🍑" : "🍐", color: "#e11d48" },
  status: "available",
  reason: null,
  jobs: [],
  fileTypes: [{ mime: id === "pdf" ? "application/pdf" : "text/plain", extensions: [id === "pdf" ? "pdf" : "txt"], opens: true, preview: "none" }],
  routes: {
    editor: `https://${id}-stage.example.dev/edit/{docId}?org={orgId}`,
    pages: id === "pdf" ? [{ id: "envelopes", title: "Envelopes", url: "https://pdf-stage.example.dev/envelopes?org={orgId}" }] : [],
  },
  executors: [],
  contractsVersion: "0.2.0",
  manifestHash: "h",
  updatedAt: "2026-12-05T10:00:00Z",
  ...over,
});

const orgApp = (appId: string, enabled: boolean): PublicOrgApp => ({ appId, name: appId, status: "available", enabled, updatedAt: null });

describe("console app registry helpers (FC3)", () => {
  it("shows available apps the org has not turned off, by name", () => {
    const apps = [app("sample"), app("pdf"), app("gone", { status: "unavailable", reason: "no binding" })];
    expect(visibleApps(apps, []).map((a) => a.id)).toEqual(["pdf", "sample"]);
    expect(visibleApps(apps, [orgApp("pdf", false), orgApp("sample", true)]).map((a) => a.id)).toEqual(["sample"]);
    expect(visibleApps(null, null)).toEqual([]);
  });

  it("builds nav entries from routes.pages with the org filled in, skipping apps without pages", () => {
    expect(appNavEntries([app("pdf"), app("sample")], "org_1")).toEqual([
      { appId: "pdf", name: "Fruit PDF", icon: "🍑", color: "#e11d48", pages: [{ id: "envelopes", title: "Envelopes", href: "https://pdf-stage.example.dev/envelopes?org=org_1" }] },
    ]);
  });

  it("adds a nav section per app, its pages external", () => {
    const sections = buildNavSections({ orgSlug: "acme" }, false, appNavEntries([app("pdf")], "org_1"));
    const pdf = sections.find((s) => s.id === "app-pdf")!;
    expect(pdf.label).toBe("Fruit PDF");
    expect(pdf.links).toEqual([{ href: "https://pdf-stage.example.dev/envelopes?org=org_1", label: "Envelopes", icon: "ExternalLink", external: true }]);
    expect(buildNavSections({}, false, appNavEntries([app("pdf")], "org_1")).some((s) => s.id === "app-pdf")).toBe(false);
  });

  it("offers Open with by file extension and fills the editor template", () => {
    const apps = [app("pdf"), app("sample")];
    expect(openWithApps(apps, "Lease.pdf").map((a) => a.id)).toEqual(["pdf"]);
    expect(openWithApps(apps, "notes.TXT").map((a) => a.id)).toEqual(["sample"]);
    expect(openWithApps(apps, "photo.png")).toEqual([]);
    expect(appEditorHref(app("pdf"), "org_1", "doc 2")).toBe("https://pdf-stage.example.dev/edit/doc%202?org=org_1");
    expect(appEditorHref(app("pdf", { routes: { editor: null, pages: [] } }), "org_1", "doc_2")).toBeNull();
    expect(isExternalHref("https://x.dev/a")).toBe(true);
    expect(isExternalHref("/orgs/acme/apps")).toBe(false);
  });
});
