"use client";

import * as React from "react";
import Link from "next/link";
import { ExternalLink, LayoutGrid } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/lib/session";
import { useApiQuery, qk } from "@/lib/query";
import { useQueryClient } from "@tanstack/react-query";
import { wrap } from "@/lib/api";
import { useOrgApps } from "@/lib/use-apps";
import { appNavEntries } from "@/lib/apps";
import { useOpenInApp } from "@/components/drive/open-in-editor";

/** The app grid: each app's fruit and name, its pages, and what it opens from the drive. */
export function Launcher({ orgId, orgSlug }: { orgId: string; orgSlug: string }) {
  const { apps, loading } = useOrgApps(orgId);
  const openInApp = useOpenInApp(orgId);
  if (loading) return <Skeleton className="h-32 w-full" />;
  if (apps.length === 0) {
    return <EmptyState icon={LayoutGrid} title="No apps yet" description="Apps appear here once they are registered and turned on for this organization." />;
  }
  const pages = new Map(appNavEntries(apps, orgId).map((e) => [e.appId, e.pages]));
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Apps">
      {apps.map((app) => {
        const opens = app.fileTypes.filter((ft) => ft.opens).flatMap((ft) => ft.extensions.map((e) => `.${e}`));
        return (
          <li key={app.id} className="flex gap-3 rounded-xl border bg-card p-4">
            <span
              aria-hidden
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-2xl"
              style={{ backgroundColor: `${app.fruit.color}22`, color: app.fruit.color }}
            >
              {app.fruit.icon}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium">{app.name}</p>
              {opens.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Opens {opens.join(", ")} files from the <Link href={`/orgs/${orgSlug}/drive`} className="underline">drive</Link>
                </p>
              )}
              {(pages.get(app.id) ?? []).map((p) => (
                <a
                  key={p.id}
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  // The page's tab gets an app token for this app and org (FC6), with no document.
                  onClick={(e) => {
                    if (!openInApp) return;
                    e.preventDefault();
                    openInApp({ appId: app.id, href: p.href });
                  }}
                  className="mr-3 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  {p.title}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Turn apps on or off for the org. The API lets org admins only; others see the state. */
export function ManageApps({ orgId }: { orgId: string }) {
  const { client } = useSession();
  const { toast } = useToast();
  const qc = useQueryClient();
  const state = useApiQuery(qk.orgApps(orgId), () => wrap(async () => (await client.apps.listForOrg(orgId)).apps));
  const [busy, setBusy] = React.useState<string | null>(null);
  if (!state.data || state.data.length === 0) return null;

  async function toggle(appId: string, enabled: boolean) {
    setBusy(appId);
    try {
      await client.apps.setForOrg(orgId, appId, enabled);
      await qc.invalidateQueries({ queryKey: qk.orgApps(orgId) });
    } catch {
      toast({ kind: "error", title: "Not changed", description: "Only organization admins can turn apps on or off." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium text-muted-foreground">For this organization</h2>
      <ul className="divide-y rounded-xl border bg-card">
        {state.data.map((a) => (
          <li key={a.appId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>
              {a.name}
              {a.status !== "available" && <span className="ml-2 text-xs text-muted-foreground">(unavailable in this environment)</span>}
            </span>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={a.enabled} disabled={busy === a.appId} onChange={(e) => void toggle(a.appId, e.target.checked)} />
              {a.enabled ? "On" : "Off"}
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
