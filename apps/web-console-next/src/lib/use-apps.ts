"use client";

import * as React from "react";
import { wrap } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApiQuery, qk } from "@/lib/query";
import { visibleApps } from "@/lib/apps";
import type { PublicApp } from "@fruit/contracts/apps";

/**
 * The apps an org's people see (FC3): the registry's available apps less those the org turned
 * off. Both queries are shared, so the nav, the launcher and Open with fetch them once.
 */
export function useOrgApps(orgId: string | null | undefined): { apps: PublicApp[]; loading: boolean } {
  const { client } = useSession();
  const registry = useApiQuery(qk.apps(), () => wrap(async () => (await client.apps.list()).apps));
  const org = useApiQuery(qk.orgApps(orgId ?? ""), () => wrap(async () => (await client.apps.listForOrg(orgId!)).apps), { enabled: !!orgId });
  const apps = React.useMemo(() => visibleApps(registry.data, org.data), [registry.data, org.data]);
  return { apps, loading: registry.loading || (!!orgId && org.loading) };
}
