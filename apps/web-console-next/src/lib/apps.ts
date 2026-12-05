/**
 * The app registry in the console (FC3): pure helpers for the launcher, the nav's app pages and
 * the drive's Open with. Dependency-free so they are unit-testable
 * (tests/web-console-next/src/apps.test.ts).
 *
 * An app shows when the registry says it is available (its manifest validated and its worker is
 * bound in this environment) and the org has not turned it off. Unavailable apps are hidden, not
 * shown broken.
 */

import { appsOpeningFile, expandAppTemplate, type PublicApp, type PublicOrgApp } from "@fruit/contracts/apps";

/** The apps this org's people see: available, and not turned off by an org admin. */
export function visibleApps(apps: PublicApp[] | null | undefined, orgApps: PublicOrgApp[] | null | undefined): PublicApp[] {
  if (!apps) return [];
  const off = new Set((orgApps ?? []).filter((o) => !o.enabled).map((o) => o.appId));
  return apps.filter((a) => a.status === "available" && !off.has(a.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export interface AppNavEntry {
  appId: string;
  name: string;
  icon: string;
  color: string;
  pages: Array<{ id: string; title: string; href: string }>;
}

/** Each visible app's pages for the nav (`routes.pages`), with `{orgId}` filled in. */
export function appNavEntries(apps: PublicApp[], orgId: string): AppNavEntry[] {
  return apps
    .filter((a) => a.routes.pages.length > 0)
    .map((a) => ({
      appId: a.id,
      name: a.name,
      icon: a.fruit.icon,
      color: a.fruit.color,
      pages: a.routes.pages.map((p) => ({ id: p.id, title: p.title, href: expandAppTemplate(p.url, { orgId }) })),
    }));
}

/** Where an app opens a document, or null when it has no editor. */
export function appEditorHref(app: Pick<PublicApp, "routes">, orgId: string, docId: string): string | null {
  return app.routes.editor ? expandAppTemplate(app.routes.editor, { orgId, docId }) : null;
}

/** The apps that offer themselves in Open with for a file of this name. */
export function openWithApps(apps: PublicApp[], fileName: string): PublicApp[] {
  return appsOpeningFile(apps, fileName);
}

/** Whether an href leaves the console (an app's page on its own origin). */
export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}
