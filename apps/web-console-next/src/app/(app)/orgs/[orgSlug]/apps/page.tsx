"use client";

import { useParams } from "next/navigation";
import { OrgScope } from "@/components/shell/org-scope";
import { Launcher, ManageApps } from "@/components/apps/launcher";

/** The launcher (FC3): every app the registry offers this org, from the apps' manifests. */
export default function AppsPage() {
  const params = useParams<{ orgSlug: string }>();
  const slug = params?.orgSlug ?? "";
  return (
    <OrgScope slug={slug}>
      {(org) => (
        <div className="mx-auto w-full max-w-3xl space-y-6 p-4">
          <h1 className="text-xl font-semibold">Apps</h1>
          <Launcher orgId={org.id} orgSlug={org.slug} />
          <ManageApps orgId={org.id} />
        </div>
      )}
    </OrgScope>
  );
}
