// Deploy identities (FC3): a GitHub Actions OIDC token, verified here, names the repository and
// ref a workflow runs for. An app registers its manifest from its own repository's main branch;
// APP_DEPLOYERS says which repositories may register which app id in this environment.
//
//   APP_DEPLOYERS = {"pdf": ["fruitwork/fruit-pdf"], "sample": ["fruitwork/fruit-core"]}
//
// The token's audience must be `fruit-core-<ENVIRONMENT>`, so a token minted for stage is refused
// by prod. RS256 only, against GitHub's published keys (cached per isolate for an hour).

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = `${GITHUB_OIDC_ISSUER}/.well-known/jwks`;
const JWKS_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_S = 60;
export const DEPLOY_REF = "refs/heads/main";

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export interface DeployClaims {
  iss: string;
  aud: string | string[];
  exp: number;
  nbf?: number;
  iat?: number;
  repository: string;
  ref: string;
  sha?: string;
  workflow_ref?: string;
}

export type DeployIdentityResult = { ok: true; identity: string; claims: DeployClaims } | { ok: false; status: 401 | 403; message: string };

let jwksCache: { at: number; keys: Jwk[] } | null = null;

/** For tests: forget the cached keys. */
export function resetJwksCache(): void {
  jwksCache = null;
}

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson<T>(s: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlBytes(s))) as T;
  } catch {
    return null;
  }
}

async function keys(fetcher: typeof fetch, now: number, refresh: boolean): Promise<Jwk[]> {
  if (!refresh && jwksCache && now - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetcher(JWKS_URL, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { at: now, keys: Array.isArray(body.keys) ? body.keys : [] };
  return jwksCache.keys;
}

/** Parse APP_DEPLOYERS; anything malformed allows nothing. */
export function parseDeployers(raw: string | undefined): Record<string, string[]> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string[]> = {};
    for (const [app, repos] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(repos)) out[app] = repos.filter((r): r is string => typeof r === "string");
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Verify `token` as a GitHub Actions OIDC token for registering `appId` in `environment`.
 * 401: not a valid token for this environment. 403: valid, but not this app's deploy identity.
 */
export async function verifyDeployIdentity(
  token: string,
  appId: string,
  environment: string,
  deployersRaw: string | undefined,
  opts: { fetcher?: typeof fetch; now?: number } = {},
): Promise<DeployIdentityResult> {
  const fetcher = opts.fetcher ?? fetch;
  const nowMs = opts.now ?? Date.now();
  const deny = (status: 401 | 403, message: string): DeployIdentityResult => ({ ok: false, status, message });

  const parts = token.split(".");
  if (parts.length !== 3) return deny(401, "not a JWT");
  const header = b64urlJson<{ alg?: string; kid?: string }>(parts[0]!);
  const claims = b64urlJson<DeployClaims>(parts[1]!);
  if (!header || !claims) return deny(401, "unreadable token");
  if (header.alg !== "RS256" || !header.kid) return deny(401, "unsupported token algorithm");

  let jwk: Jwk | undefined;
  try {
    jwk = (await keys(fetcher, nowMs, false)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await keys(fetcher, nowMs, true)).find((k) => k.kid === header.kid);
  } catch {
    return deny(401, "the issuer's keys are unavailable");
  }
  if (!jwk || jwk.kty !== "RSA") return deny(401, "unknown signing key");

  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return deny(401, "bad signature");

  const now = Math.floor(nowMs / 1000);
  const audience = `fruit-core-${environment}`;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== GITHUB_OIDC_ISSUER) return deny(401, "wrong issuer");
  if (!auds.includes(audience)) return deny(401, `audience must be ${audience}`);
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S < now) return deny(401, "expired");
  if (typeof claims.nbf === "number" && claims.nbf - CLOCK_SKEW_S > now) return deny(401, "not yet valid");

  const allowed = parseDeployers(deployersRaw)[appId] ?? [];
  if (!allowed.includes(claims.repository)) return deny(403, `${claims.repository} may not register ${appId} in ${environment}`);
  if (claims.ref !== DEPLOY_REF) return deny(403, `registrations come from ${DEPLOY_REF}, not ${claims.ref}`);
  return { ok: true, identity: `repo:${claims.repository}@${claims.ref}${claims.sha ? `#${claims.sha.slice(0, 12)}` : ""}`, claims };
}
