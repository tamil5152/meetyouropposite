export interface Guest { gid: string; name: string; lang: string }

/** What a chat room needs to know about one side. Signed by the matchmaker. */
export interface Pass { room: string; gid: string; name: string; partnerGid: string; partnerName: string }

const enc = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string) {
  if (!secret) throw new Error("SESSION_SECRET is not set. Run: npx wrangler secret put SESSION_SECRET");
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
  }
  return key;
}

function toB64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** `kind` keeps a guest cookie from being accepted as a room pass, and the reverse. */
export async function sign(secret: string, kind: "guest" | "pass", data: object, ttlMs: number) {
  const body = toB64(enc.encode(JSON.stringify({ ...data, exp: Date.now() + ttlMs })));
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${kind}.${body}`));
  return `${body}.${toB64(new Uint8Array(mac))}`;
}

export async function verify<T>(secret: string, kind: "guest" | "pass", token: string | undefined): Promise<T | null> {
  const key = await hmacKey(secret);
  try {
    const [body, mac] = (token ?? "").split(".");
    if (!body || !mac) return null;
    if (!(await crypto.subtle.verify("HMAC", key, fromB64(mac), enc.encode(`${kind}.${body}`)))) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64(body)));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

/** One-way hash of network + browser. Narrower than the IP alone, which a whole campus may share. */
export async function deviceHash(secret: string, req: Request) {
  const id = `${req.headers.get("CF-Connecting-IP") ?? "local"}|${req.headers.get("User-Agent") ?? ""}`;
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`device.${id}`));
  return `d_${toB64(new Uint8Array(mac).slice(0, 15))}`;
}
