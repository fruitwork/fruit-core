"use client";

import * as React from "react";
import { useSession } from "@/lib/session";
import { appConfig } from "@/lib/app-config";
import { EDITOR_APP_ID, editorOrigin, editorUrl, handoffReply, hrefOrigin, isEditorHello, mintAppToken } from "@/lib/drive";

const HANDOFF_WINDOW_MS = 60_000;

/** What an app's tab is opened for: the app, its page, and the document it opens (if any). */
export interface AppOpen {
  appId: string;
  href: string;
  documentId?: string | null | undefined;
}

/**
 * Open an app's page in a new tab and, when that tab says hello, hand it an app token (FC6) for
 * that app, this org and the document (see lib/drive.ts). The tab never gets the console's
 * session: if no token can be minted it gets nothing and says it could not open. Returns null
 * when signed out.
 */
export function useOpenInApp(orgId: string): ((open: AppOpen) => void) | null {
  const { token, target } = useSession();
  return React.useMemo(() => {
    if (!token) return null;
    return ({ appId, href, documentId }: AppOpen) => {
      const origin = hrefOrigin(href);
      if (!origin) return;
      // Not noopener: the tab's hello comes back through window.opener, and it accepts the reply
      // only from this window and this origin.
      const tab = window.open(href, "_blank");
      if (!tab) return;
      let minting = false;
      const onMessage = (event: MessageEvent) => {
        if (minting || !isEditorHello(event, { origin, window: tab })) return;
        minting = true;
        void mintAppToken(target.url, token, { appId, orgId, documentId }).then((appToken) => {
          const reply = appToken ? handoffReply(event, { origin, window: tab, token: appToken, apiBase: target.url, orgId }) : null;
          if (reply) tab.postMessage(reply, origin);
          stop();
        });
      };
      const timer = window.setTimeout(() => stop(), HANDOFF_WINDOW_MS);
      const stop = () => {
        window.removeEventListener("message", onMessage);
        window.clearTimeout(timer);
      };
      window.addEventListener("message", onMessage);
    };
  }, [orgId, token, target]);
}

/** The drive's own Open: Fruit PDF's editor for this document (useOpenInApp). */
export function useOpenInEditor(orgId: string): ((docId: string) => void) | null {
  const { target } = useSession();
  const openInApp = useOpenInApp(orgId);
  return React.useMemo(() => {
    if (!openInApp) return null;
    return (docId: string) =>
      openInApp({ appId: EDITOR_APP_ID, href: editorUrl(editorOrigin(appConfig(), target.name), orgId, docId), documentId: docId });
  }, [openInApp, orgId, target]);
}
