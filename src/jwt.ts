/**
 * Checks the token Cloudflare Access puts on every request (Cf-Access-Jwt-Assertion): signed by the team's keys,
 * meant for this app (audience), not expired. People carry an email; app servers using a service token carry
 * common_name (the token's client id) instead.
 */

export interface Claims {
  email?: string;
  common_name?: string;
  aud: string | string[];
  iss: string;
  exp: number;
  nbf?: number;
}

interface Jwk extends JsonWebKey {
  kid?: string;
}

export type KeyFetcher = (team: string) => Promise<Jwk[]>;

let cache: { team: string; keys: Jwk[]; until: number } | null = null;

export const fetchTeamKeys: KeyFetcher = async (team) => {
  const now = Date.now();
  if (cache && cache.team === team && cache.until > now) return cache.keys;
  const res = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Access keys: HTTP ${res.status}`);
  const body = (await res.json()) as { keys: Jwk[] };
  cache = { team, keys: body.keys, until: now + 60 * 60 * 1000 };
  return body.keys;
};

export function b64urlBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function part<T>(text: string | undefined): T {
  if (!text) throw new Error("bad token");
  return JSON.parse(new TextDecoder().decode(b64urlBytes(text))) as T;
}

/** The token's claims when it is valid for this team and audience, else null. */
export async function verifyAccessToken(
  token: string,
  team: string,
  aud: string,
  keys: KeyFetcher = fetchTeamKeys,
  nowS: number = Math.floor(Date.now() / 1000),
): Promise<Claims | null> {
  if (!token || !team || !aud) return null;
  const pieces = token.split(".");
  if (pieces.length !== 3) return null;
  const [head, body, sig] = pieces as [string, string, string];
  try {
    const header = part<{ alg: string; kid?: string }>(head);
    if (header.alg !== "RS256") return null;
    const jwk = (await keys(team)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, [
      "verify",
    ]);
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlBytes(sig),
      new TextEncoder().encode(`${head}.${body}`),
    );
    if (!ok) return null;
    const claims = part<Claims>(body);
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) return null;
    if (claims.iss !== `https://${team}.cloudflareaccess.com`) return null;
    if (typeof claims.exp !== "number" || claims.exp < nowS) return null;
    if (claims.nbf && claims.nbf > nowS + 60) return null;
    return claims;
  } catch {
    return null;
  }
}
