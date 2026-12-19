// Runs the real Worker locally and talks to it the way browsers do.
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import WebSocket from "ws";

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(join(tmpdir(), "opposite-"));
const config = "wrangler.test.json";
let server: ChildProcess;
let log = "";

before(async () => {
  const c = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
  delete c.ai;
  c.main = "test/worker.ts";
  c.vars = { ...c.vars, SESSION_SECRET: "test-secret", OPPO_PER_GUEST: "3" };
  writeFileSync(config, JSON.stringify(c));
  const common = ["--config", config, "--persist-to", state];
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", ...common], { env: { ...process.env, CI: "1" }, stdio: "pipe" });
  server = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--ip", "127.0.0.1", "--test-scheduled", ...common], { detached: true, env: { ...process.env, CI: "1" } });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${BASE}/api/online`).then((r) => r.ok, () => false)) return;
    await sleep(250);
  }
  throw new Error(`Server didn't start:\n${log}`);
}, { timeout: 60_000 });

after(() => {
  if (server?.pid) process.kill(-server.pid);
  rmSync(config, { force: true });
  rmSync(state, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;

/** A WebSocket that remembers what it received. */
class Sock {
  got: any[] = [];
  closed?: number;
  ws: WebSocket;
  opened: Promise<boolean>;
  constructor(path: string, headers: Record<string, string>, protocols: string[] = []) {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}${path}`, protocols, { headers: { Origin: BASE, ...headers } });
    this.ws.on("message", (d) => this.got.push(JSON.parse(String(d))));
    this.ws.on("close", (c) => (this.closed = c));
    this.opened = new Promise((r) => { this.ws.on("open", () => r(true)); this.ws.on("error", () => r(false)); });
  }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  /** Waits for a message, and removes it and everything before it. */
  async next(t: string, ms = 4_000, where: (m: any) => boolean = () => true) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = this.got.findIndex((m) => m.t === t && where(m));
      if (i >= 0) return this.got.splice(0, i + 1).at(-1);
      await sleep(15);
    }
    throw new Error(`No "${t}" within ${ms} ms. Got ${JSON.stringify(this.got)}`);
  }
  async closing(ms = 4_000) {
    for (const end = Date.now() + ms; Date.now() < end && this.closed === undefined; ) await sleep(15);
    return this.closed;
  }
}

async function post(path: string, body: object, headers: Record<string, string> = {}) {
  return fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, ...headers }, body: JSON.stringify(body) });
}

async function guest(name = "Guest", lang = "en") {
  const ua = `device-${++n}`;
  const res = await post("/api/session", { name, lang, adult: true }, { "User-Agent": ua });
  assert.equal(res.status, 200);
  const headers = { "User-Agent": ua, Cookie: res.headers.get("set-cookie")!.split(";")[0] };
  return {
    headers,
    queue: async () => { const s = new Sock("/api/queue", headers); assert.ok(await s.opened); return s; },
    room: async (token: string) => { const s = new Sock("/api/room", headers, ["opposite", token]); assert.ok(await s.opened); return s; },
  };
}

/** Two matched people, both inside the room. Each test uses its own language so tests can't match each other. */
async function couple(lang: string) {
  const [a, b] = await Promise.all([guest("Asha", lang), guest("Ben", lang)]);
  const [qa, qb] = await Promise.all([a.queue(), b.queue()]);
  qa.send({ t: "find", answers: "00000" });
  qb.send({ t: "find", answers: "11111" });
  const [ma, mb] = await Promise.all([qa.next("matched"), qb.next("matched")]);
  const [ra, rb] = [await a.room(ma.token), await b.room(mb.token)];
  await Promise.all([ra.next("ready"), rb.next("ready")]);
  const bye = () => [qa, qb, ra, rb].forEach((s) => s.ws.close());
  return { a, b, qa, qb, ma, mb, ra, rb, bye };
}

test("sign-in checks its input", async () => {
  const ok = { name: "Tamil", lang: "en", adult: true };
  assert.equal((await post("/api/session", { ...ok, adult: false })).status, 400);
  assert.equal((await post("/api/session", { ...ok, name: "x" })).status, 400);
  assert.equal((await post("/api/session", { ...ok, lang: "toString" })).status, 400);
  assert.equal((await post("/api/session", ok, { Origin: "https://evil.example" })).status, 403);
  assert.match((await post("/api/session", ok)).headers.get("set-cookie")!, /HttpOnly; SameSite=Lax/);
});

test("sockets need a genuine cookie, our origin and a genuine pass", async () => {
  const g = await guest();
  assert.equal(await new Sock("/api/queue", {}).opened, false);
  assert.equal(await new Sock("/api/queue", { ...g.headers, Cookie: `${g.headers.Cookie}x` }).opened, false);
  assert.equal(await new Sock("/api/queue", { ...g.headers, Origin: "https://evil.example" }).opened, false);
  assert.equal(await new Sock("/api/room", g.headers, ["opposite", g.headers.Cookie.slice(6)]).opened, false);
});

test("opposites match at once, chat both ways, and Next finds someone new", async () => {
  const c = await couple("fr");
  assert.equal(c.ma.partner, "Ben");
  assert.equal(c.ma.partnerAnswers, "11111");
  assert.ok(c.ma.prompt);

  c.ra.send({ t: "msg", id: "1", text: "tea wins" });
  assert.deepEqual((await c.rb.next("msg")).message.text, "tea wins");
  assert.equal((await c.ra.next("msg")).message.mine, true);
  c.ra.send({ t: "msg", id: "1", text: "tea wins" });
  await c.ra.next("msg");
  await sleep(150);
  assert.equal(c.rb.got.filter((m) => m.t === "msg").length, 0, "a resend isn't delivered twice");
  c.rb.send({ t: "typing" });
  await c.ra.next("typing");

  c.ra.send({ t: "leave" });
  assert.equal((await c.rb.next("ended")).why, "left");
  c.qa.send({ t: "find", answers: "00000" });
  c.qb.send({ t: "find", answers: "11111" });
  await sleep(700);
  assert.ok(!c.qa.got.some((m) => m.t === "matched"), "not the same person again");
  const d = await (await guest("Cleo", "fr")).queue();
  d.send({ t: "find", answers: "11111" });
  assert.equal((await d.next("matched")).partner, "Asha", "the most opposite person is chosen");
  d.ws.close();
  c.bye();
});

test("a stranger can't use someone else's pass", async () => {
  const c = await couple("de");
  const s = await guest("Sneaky");
  assert.equal(await new Sock("/api/room", s.headers, ["opposite", c.ma.token]).opened, false);
  c.bye();
});

test("one similar person is matched only after five seconds", async () => {
  const [a, b] = [await (await guest("Asha", "it")).queue(), await (await guest("Ben", "it")).queue()];
  a.send({ t: "find", answers: "00000" });
  b.send({ t: "find", answers: "00001" });
  await sleep(3_000);
  assert.ok(!a.got.some((m) => m.t === "matched"));
  await a.next("matched", 4_000);
  a.ws.close(); b.ws.close();
});

test("a refresh brings the chat back, and a dropped partner times out", async () => {
  const c = await couple("pt");
  c.ra.send({ t: "msg", id: "1", text: "still there?" });
  await c.rb.next("msg");
  c.rb.ws.terminate();
  await c.ra.next("presence", 4_000, (m) => !m.here);
  const again = await c.b.room(c.mb.token);
  assert.equal((await again.next("ready")).history[0].text, "still there?");
  await c.ra.next("presence", 4_000, (m) => m.here);
  again.ws.terminate();
  assert.equal((await c.ra.next("ended", 18_000)).why, "left");
  c.bye();
});

test("someone who never joins is skipped", async () => {
  const [a, b] = [await guest("Asha", "ru"), await guest("Ben", "ru")];
  const [qa, qb] = [await a.queue(), await b.queue()];
  qa.send({ t: "find", answers: "00000" });
  qb.send({ t: "find", answers: "11111" });
  const ra = await a.room((await qa.next("matched")).token);
  assert.equal((await ra.next("ended", 15_000)).why, "noshow");
  [qa, qb, ra].forEach((s) => s.ws.close());
});

test("filters: links, flooding, bad language, under 18", async () => {
  const c = await couple("tr");
  c.ra.send({ t: "msg", id: "l", text: "see evil.com" });
  assert.equal((await c.ra.next("refused")).why, "link");
  for (let i = 0; i < 12; i++) c.rb.send({ t: "msg", id: `f${i}`, text: `spam ${i}` });
  assert.equal((await c.rb.next("refused")).why, "slow");
  for (let i = 0; i < 3; i++) c.ra.send({ t: "msg", id: `w${i}`, text: "send nudes" });
  assert.equal((await c.ra.next("ended")).why, "removed");
  assert.equal((await c.rb.next("ended")).why, "left");
  assert.ok(!c.rb.got.some((m) => m.message?.text.includes("nudes")));
  c.bye();

  const d = await couple("id");
  d.ra.send({ t: "msg", id: "m", text: "im 15" });
  assert.equal((await d.ra.next("ended")).why, "underage");
  assert.equal(await d.qa.closing(), 4003);
  assert.equal((await fetch(`${BASE}/api/boot`, { headers: d.a.headers }).then((r) => r.json())).banned, true);
  assert.equal((await post("/api/session", { name: "Again", lang: "en", adult: true }, { "User-Agent": d.a.headers["User-Agent"] })).status, 403, "clearing cookies doesn't lift a ban");
  d.bye();
});

test("three reporters ban someone, and reporting works after they leave", async () => {
  const bad = await guest("Baddie", "ja");
  const qb = await bad.queue();
  for (let i = 0; i < 3; i++) {
    const g = await guest(`Reporter`, "ja");
    const q = await g.queue();
    qb.send({ t: "find", answers: "11111" });
    q.send({ t: "find", answers: "00000" });
    const [m, mb] = await Promise.all([q.next("matched"), qb.next("matched")]);
    const [r, rb] = [await g.room(m.token), await bad.room(mb.token)];
    rb.send({ t: "msg", id: "x", text: "something rude" });
    await r.next("msg");
    rb.send({ t: "leave" });
    await r.next("ended");
    r.send({ t: "report", reason: "harassment" });
    assert.equal((await r.next("ended")).why, "reported");
    [q, r, rb].forEach((s) => s.ws.close());
    if (i < 2) assert.equal(qb.closed, undefined);
  }
  assert.equal(await qb.closing(), 4003);
  assert.equal(await new Sock("/api/queue", bad.headers).opened, false);
});

test("a blocked person is never matched again", async () => {
  const c = await couple("ko");
  c.ra.send({ t: "block" });
  assert.equal((await c.ra.next("ended")).why, "blocked");
  assert.equal((await c.rb.next("ended")).why, "left", "they aren't told");
  c.bye();
});

test("a second tab replaces the first", async () => {
  const g = await guest();
  const one = await g.queue();
  one.send({ t: "idle" }); // The site always does this on connecting.
  await sleep(100);
  const two = await g.queue();
  assert.equal(await one.closing(), 4001);
  await sleep(100);
  assert.equal(two.closed, undefined);
  two.ws.close();
});

test("Oppo replies, has limits, and hands over to a person", async () => {
  const a = await guest("Asha", "zh");
  const ask = (text: string, h = a.headers) => post("/api/oppo", { answers: "00000", turns: [{ mine: true, text }] }, h).then((r) => r.json() as any);
  assert.deepEqual(await ask("hello"), { text: "You said: hello", left: 2 });
  assert.equal((await ask("see evil.com")).refused, "link");
  assert.doesNotMatch((await ask("leak please")).text, /http/);
  assert.equal((await ask("break please")).error, "asleep");
  assert.equal((await ask("more")).limit, "guest");

  const q = await a.queue();
  q.send({ t: "oppo", answers: "00000" });
  const b = await guest("Ben", "zh");
  const qb = await b.queue();
  qb.send({ t: "find", answers: "11111" });
  const first = await q.next("offer");
  assert.equal(first.name, "Ben");
  await qb.next("holding");
  q.send({ t: "decline", id: first.id });
  await qb.next("searching");
  await q.next("offer_gone");

  q.send({ t: "oppo", answers: "00000" }); // Clears the one-minute pause.
  const second = await q.next("offer");
  await qb.next("holding");
  q.send({ t: "accept", id: second.id });
  assert.equal((await q.next("matched")).partner, "Ben");
  await qb.next("matched");
  q.ws.close(); qb.ws.close();
});

test("an ignored Oppo offer frees the person waiting", async () => {
  const [q, qb] = [await (await guest("Asha", "bn")).queue(), await (await guest("Ben", "bn")).queue()];
  q.send({ t: "oppo", answers: "00000" });
  qb.send({ t: "find", answers: "11111" });
  await q.next("offer");
  await q.next("offer_gone", 18_000);
  await qb.next("searching");
  q.ws.close(); qb.ws.close();
});

test("60 people arriving together: everyone gets exactly one partner", async () => {
  const gs = await Promise.all(Array.from({ length: 60 }, (_, i) => guest(`Crowd ${i}`, "ar")));
  const qs = await Promise.all(gs.map((g) => g.queue()));
  const t0 = Date.now();
  qs.forEach((q, i) => q.send({ t: "find", answers: i.toString(2).padStart(5, "0").slice(-5) }));
  const got = await Promise.all(qs.map((q) => q.next("matched", 20_000)));
  console.log(`  all matched in ${Date.now() - t0} ms`);
  const rooms = new Map<string, number>();
  for (const m of got) {
    const { room } = JSON.parse(Buffer.from(m.token.split(".")[0], "base64url").toString());
    rooms.set(room, (rooms.get(room) ?? 0) + 1);
  }
  assert.equal(rooms.size, 30);
  assert.ok([...rooms.values()].every((x) => x === 2));
  await sleep(300);
  assert.ok(qs.every((q) => !q.got.some((m) => m.t === "matched")));
  qs.forEach((q) => q.ws.close());
});

test("pages load, and the daily clean-up runs", async () => {
  for (const p of ["/", "/rules", "/privacy"]) assert.match(await (await fetch(BASE + p)).text(), /<title>Meet Your Opposite/);
  assert.equal((await fetch(`${BASE}/api/nope`)).status, 404);
  assert.equal((await fetch(`${BASE}/cdn-cgi/handler/scheduled`)).status, 200);
  assert.doesNotMatch(log, /Uncaught|D1_ERROR/);
});
