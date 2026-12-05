// App tokens (FC6; PW11, risk PW-N): minted from a session only, for one registered app that is on
// in the org, one org and optionally one document, at most 8 hours and never past the session,
// stored as a hash, dead when the session is revoked. Ported from Pagewell's editor-token tests.
import { createFakeRepository } from "./helpers/fake-repository";
import crypto from "node:crypto";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: crypto.webcrypto });
}
if (typeof globalThis.crypto.randomUUID !== "function") {
  (globalThis.crypto as unknown as { randomUUID: () => string }).randomUUID = () => crypto.randomUUID();
}

import { createAuthService, APP_TOKEN_TTL_MS } from "../../../apps/identity-worker/src/services/auth";
import { hashSha256 } from "../../../apps/identity-worker/src/crypto";

const ORG = "org_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const DOC = "doc_11111111111111111111111111111111";
const APP = "pdf";
const ORG_UUID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const T0 = new Date("2026-01-15T10:00:00.000Z");

async function signedIn() {
  const repo = createFakeRepository();
  let now = T0;
  const auth = createAuthService({ repo, now: () => now });
  const start = await auth.startLogin("user@example.com");
  if ("error" in start) throw new Error("startLogin failed");
  const complete = await auth.completeLogin(start.challengeId, start.rawCode);
  if ("error" in complete) throw new Error("completeLogin failed");
  return { repo, auth, session: complete.token, at: (d: Date) => (now = d) };
}

describe("app tokens", () => {
  it("are minted from a session for one org and document, and resolve as that user with that scope", async () => {
    const { repo, auth, session } = await signedIn();
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    expect(minted.token).toMatch(/^fwa_[0-9a-f]{64}$/);
    expect(minted.expiresAt.getTime() - T0.getTime()).toBe(APP_TOKEN_TTL_MS);

    // Only the hash is stored.
    const stored = [...repo._appTokens.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(await hashSha256(minted.token));
    expect(JSON.stringify(stored)).not.toContain(minted.token);

    const resolved = await auth.resolveBearer(minted.token);
    if ("error" in resolved) throw new Error(resolved.message);
    const sessionActor = await auth.resolveBearer(session);
    if ("error" in sessionActor) throw new Error(sessionActor.message);
    expect(resolved.actorType).toBe("user");
    expect(resolved.actorId).toBe(sessionActor.actorId);
    expect(resolved.scope).toEqual({ kind: "app", appId: APP, orgId: ORG, documentId: DOC });
    // It is not a session: nothing session-shaped comes back for it.
    expect(resolved.session).toBeUndefined();

    expect(repo._securityEvents.some((e) => e.eventType === "app_token.created")).toBe(true);
  });

  it("cannot be minted from an API key, from another app token, or without a token", async () => {
    const { auth, session } = await signedIn();
    const first = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in first) throw new Error(first.message);
    for (const bearer of [first.token, `sps_key_${"0".repeat(64)}`, "", "garbage"]) {
      const r = await auth.mintAppToken(bearer, { appId: APP, orgId: ORG, documentId: DOC });
      expect("error" in r && r.error).toBe("unauthenticated");
    }
  });

  it("need a well-formed app, org and (when given) document id", async () => {
    const { auth, session } = await signedIn();
    for (const [app, org, doc] of [
      [APP, "org_1", DOC],
      [APP, ORG, "doc_1"],
      [APP, ORG, `${DOC}/../x`],
      [APP, undefined, DOC],
      [APP, ORG, 42],
      [undefined, ORG, DOC],
      ["PDF", ORG, DOC],
      ["p", ORG, DOC],
      [42, ORG, DOC],
    ]) {
      const r = await auth.mintAppToken(session, { appId: app, orgId: org, documentId: doc });
      expect("error" in r && r.error).toBe("validation_failed");
    }
  });

  it("are minted only for a registered app that is on in the org", async () => {
    const { repo, auth, session } = await signedIn();
    expect(await auth.mintAppToken(session, { appId: "nope", orgId: ORG, documentId: DOC })).toMatchObject({ error: "not_found" });
    repo._apps.add(`${APP}@${ORG_UUID}`); // an admin turned it off in this org
    expect(await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC })).toMatchObject({ error: "not_found" });
    expect(repo._appTokens.size).toBe(0);
  });

  it("may name no document: the app's org-level pages", async () => {
    const { auth, session } = await signedIn();
    for (const documentId of [undefined, null]) {
      const minted = await auth.mintAppToken(session, { appId: "sample", orgId: ORG, documentId });
      if ("error" in minted) throw new Error(minted.message);
      const resolved = await auth.resolveBearer(minted.token);
      if ("error" in resolved) throw new Error(resolved.message);
      expect(resolved.scope).toEqual({ kind: "app", appId: "sample", orgId: ORG, documentId: null });
      // Renewal keeps the same scope.
      const renewed = await auth.renewAppToken(minted.token);
      if ("error" in renewed) throw new Error(renewed.message);
      const again = await auth.resolveBearer(renewed.token);
      if ("error" in again) throw new Error(again.message);
      expect(again.scope).toEqual({ kind: "app", appId: "sample", orgId: ORG, documentId: null });
    }
  });

  it("stop working after 8 hours", async () => {
    const { auth, session, at } = await signedIn();
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    at(new Date(T0.getTime() + APP_TOKEN_TTL_MS - 1000));
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(false);
    at(new Date(T0.getTime() + APP_TOKEN_TTL_MS));
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(true);
  });

  it("never outlive their session", async () => {
    const { repo, auth, session, at } = await signedIn();
    const s = [...repo._sessions.values()][0]!;
    s.expiresAt = new Date(T0.getTime() + 60 * 60 * 1000);
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    expect(minted.expiresAt.getTime()).toBe(s.expiresAt.getTime());
    at(new Date(s.expiresAt.getTime()));
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(true);
  });

  it("die when their session is signed out", async () => {
    const { auth, session } = await signedIn();
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    expect("error" in (await auth.logout(session))).toBe(false);
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(true);
  });

  it("stop working, and cannot renew, once an admin turns the app off in the org (FC10)", async () => {
    const { repo, auth, session } = await signedIn();
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(false);
    repo._apps.add(`${APP}@${ORG_UUID}`);
    const resolved = await auth.resolveBearer(minted.token);
    expect("error" in resolved && resolved.error).toBe("unauthenticated");
    expect("error" in (await auth.renewAppToken(minted.token))).toBe(true);
    repo._apps.delete(`${APP}@${ORG_UUID}`); // turned back on: the same tab works again
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(false);
  });

  it("are unknown when malformed or never minted", async () => {
    const { auth } = await signedIn();
    for (const t of [`fwa_${"0".repeat(64)}`, "fwa_short", `fwa_${"Z".repeat(64)}`]) {
      expect("error" in (await auth.resolveBearer(t))).toBe(true);
    }
  });
});

describe("renewing an app token (PW-91)", () => {
  it("gives a fresh token for the same document; the old one works a minute more, then stops", async () => {
    const { auth, session, at } = await signedIn();
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    at(new Date(T0.getTime() + 7 * 3_600_000)); // an hour before it would run out
    const renewed = await auth.renewAppToken(minted.token);
    if ("error" in renewed) throw new Error(renewed.message);
    expect(renewed.token).not.toBe(minted.token);
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(minted.expiresAt.getTime());
    const fresh = await auth.resolveBearer(renewed.token);
    if ("error" in fresh) throw new Error(fresh.message);
    expect(fresh.scope).toEqual({ kind: "app", appId: APP, orgId: ORG, documentId: DOC });
    // The old token: still good for in-flight requests, gone after the grace minute.
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(false);
    at(new Date(T0.getTime() + 7 * 3_600_000 + 61_000));
    expect("error" in (await auth.resolveBearer(minted.token))).toBe(true);
    expect("error" in (await auth.resolveBearer(renewed.token))).toBe(false);
  });

  it("only a live app token renews: not a session, not an expired one, not after sign-out", async () => {
    const { auth, session, at } = await signedIn();
    expect(await auth.renewAppToken(session)).toMatchObject({ error: "unauthenticated" });
    const minted = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in minted) throw new Error(minted.message);
    at(new Date(minted.expiresAt.getTime() + 1));
    expect(await auth.renewAppToken(minted.token)).toMatchObject({ error: "unauthenticated" });
    at(T0);
    const again = await auth.mintAppToken(session, { appId: APP, orgId: ORG, documentId: DOC });
    if ("error" in again) throw new Error(again.message);
    await auth.logout(session);
    expect(await auth.renewAppToken(again.token)).toMatchObject({ error: "unauthenticated" });
  });
});
