import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { LANGS, validAnswers } from "../shared/cards.ts";
import { checkMessage, checkName } from "../shared/moderation.ts";
import type { Boot } from "../shared/protocol.ts";
import { deviceHash, sign, verify, type Guest, type Pass } from "./auth.ts";
import { ban, DAY, isBanned, matchmaker, type Env } from "./env.ts";
import { ensureTables, prepare } from "./setup.ts";
import { askOppo, type Turn } from "./oppo.ts";

export { Matchmaker } from "./matchmaker.ts";
export { ChatRoom } from "./room.ts";

const app = new Hono<{ Bindings: Env }>();
const COOKIE = "guest";

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: "server", part: /D1|database|sql/i.test(String(e)) ? "database" : "other" }, 500);
});

// Only our own pages may change anything or open a chat socket.
app.use("/api/*", async (c, next) => {
  const upgrade = c.req.header("Upgrade")?.toLowerCase() === "websocket";
  if (c.req.method !== "GET" || upgrade) {
    const origin = c.req.header("Origin");
    if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: "origin" }, 403);
    const { success } = await c.env.RL_NET.limit({ key: c.req.header("CF-Connecting-IP") ?? "local" });
    if (!success) return c.json({ error: "slow_down" }, 429);
  }
  c.env = await prepare(c.env);
  await next();
});

// Polled by many people, so remember the answer briefly.
let online = { n: 0, at: 0 };
async function onlineCount(env: Env) {
  if (Date.now() - online.at > 5_000) online = { n: await matchmaker(env).online(), at: Date.now() };
  return online.n;
}

app.get("/api/online", async (c) => c.json({ online: await onlineCount(c.env) }));

app.get("/api/boot", async (c) => {
  const [guest, dev, n] = await Promise.all([
    verify<Guest>(c.env.SESSION_SECRET, "guest", getCookie(c, COOKIE)),
    deviceHash(c.env.SESSION_SECRET, c.req.raw),
    onlineCount(c.env),
  ]);
  const body: Boot = {
    name: guest?.name ?? null,
    lang: guest?.lang ?? null,
    online: n,
    siteKey: c.env.TURNSTILE_SECRET_KEY ? c.env.TURNSTILE_SITE_KEY : "",
    contact: c.env.CONTACT_EMAIL,
    banned: await isBanned(c.env, dev, guest?.gid ?? dev),
  };
  return c.json(body);
});

async function human(env: Env, token: unknown, ip: string | undefined) {
  if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY) return true;
  if (typeof token !== "string" || !token) return false;
  const body = new FormData();
  body.set("secret", env.TURNSTILE_SECRET_KEY);
  body.set("response", token);
  if (ip) body.set("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  return ((await res.json()) as { success: boolean }).success;
}

app.post("/api/session", async (c) => {
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const name = checkName(b.name);
  if (!name) return c.json({ error: "name" }, 400);
  if (b.adult !== true) return c.json({ error: "adult" }, 400);
  if (typeof b.lang !== "string" || !Object.hasOwn(LANGS, b.lang)) return c.json({ error: "lang" }, 400);
  if (!(await human(c.env, b.check, c.req.header("CF-Connecting-IP")))) return c.json({ error: "check" }, 403);

  const old = await verify<Guest>(c.env.SESSION_SECRET, "guest", getCookie(c, COOKIE));
  const guest: Guest = { gid: old?.gid ?? `g_${crypto.randomUUID()}`, name, lang: b.lang };
  if (await isBanned(c.env, guest.gid, await deviceHash(c.env.SESSION_SECRET, c.req.raw))) return c.json({ error: "banned" }, 403);

  const ttl = 30 * DAY;
  setCookie(c, COOKIE, await sign(c.env.SESSION_SECRET, "guest", guest, ttl), {
    httpOnly: true, sameSite: "Lax", path: "/", maxAge: ttl / 1000, secure: new URL(c.req.url).protocol === "https:",
  });
  return c.json({ name, lang: guest.lang });
});

/** The signed-in guest, or the response to send instead. */
async function admit(env: Env, req: Request, cookie: string | undefined): Promise<{ guest: Guest; dev: string } | Response> {
  const guest = await verify<Guest>(env.SESSION_SECRET, "guest", cookie);
  if (!guest) return Response.json({ error: "session" }, { status: 401 });
  const dev = await deviceHash(env.SESSION_SECRET, req);
  if (await isBanned(env, guest.gid, dev)) return Response.json({ error: "banned" }, { status: 403 });
  return { guest, dev };
}

app.get("/api/queue", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return c.text("Expected a WebSocket", 426);
  const ok = await admit(c.env, c.req.raw, getCookie(c, COOKIE));
  if (ok instanceof Response) return ok;
  const req = new Request(c.req.raw);
  req.headers.set("X-Guest", encodeURIComponent(JSON.stringify(ok.guest)));
  return matchmaker(c.env).fetch(req);
});

// The room pass travels as a WebSocket subprotocol, so it stays out of URLs and logs.
app.get("/api/room", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return c.text("Expected a WebSocket", 426);
  const ok = await admit(c.env, c.req.raw, getCookie(c, COOKIE));
  if (ok instanceof Response) return ok;
  const token = c.req.header("Sec-WebSocket-Protocol")?.split(",")[1]?.trim();
  const pass = await verify<Pass>(c.env.SESSION_SECRET, "pass", token);
  if (!pass || pass.gid !== ok.guest.gid) return c.json({ error: "pass" }, 403);
  const req = new Request(c.req.raw);
  req.headers.set("X-Pass", encodeURIComponent(JSON.stringify(pass)));
  req.headers.set("X-Device", ok.dev);
  return c.env.ROOM.getByName(pass.room).fetch(req);
});

app.post("/api/oppo", async (c) => {
  const ok = await admit(c.env, c.req.raw, getCookie(c, COOKIE));
  if (ok instanceof Response) return ok;
  const { success } = await c.env.RL_OPPO.limit({ key: ok.guest.gid });
  if (!success) return c.json({ error: "slow_down" }, 429);
  if (!c.env.AI) return c.json({ error: "asleep" }, 503);

  const b = await c.req.json<{ answers?: unknown; turns?: unknown }>().catch(() => ({}) as { answers?: unknown; turns?: unknown });
  if (!validAnswers(b.answers) || !Array.isArray(b.turns)) return c.json({ error: "bad_request" }, 400);
  const turns: Turn[] = b.turns
    .slice(-8)
    .filter((t) => typeof t?.text === "string")
    .map((t) => ({ mine: t.mine === true, text: t.text.slice(0, 300) }));
  const last = turns.at(-1);
  if (!last?.mine) return c.json({ error: "bad_request" }, 400);

  const checked = checkMessage(last.text);
  if ("refused" in checked) {
    if (checked.refused === "minor") {
      await ban(c.env, [ok.guest.gid, ok.dev], "said they are under 18");
      await matchmaker(c.env).kick(ok.guest.gid);
    }
    return c.json({ refused: checked.refused });
  }
  try {
    return c.json(await askOppo(c.env, ok.guest, b.answers, turns));
  } catch (e) {
    console.error("oppo", e);
    return c.json({ error: "asleep" }, 503);
  }
});

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

export default {
  fetch: app.fetch,
  // Daily clean-up: nothing is kept longer than the privacy page says.
  async scheduled(_event, env) {
    const now = Date.now();
    await ensureTables(env);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM reports WHERE created_at < ?").bind(now - 90 * DAY),
      env.DB.prepare("DELETE FROM bans WHERE until < ?").bind(now),
      env.DB.prepare("DELETE FROM oppo_usage WHERE day < ?").bind(new Date(now - 2 * DAY).toISOString().slice(0, 10)),
    ]);
    await matchmaker(env).tidy();
  },
} satisfies ExportedHandler<Env>;
