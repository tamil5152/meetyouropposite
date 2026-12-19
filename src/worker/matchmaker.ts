import { DurableObject } from "cloudflare:workers";
import { AGREE_PROMPT, AXES, differences, validAnswers } from "../shared/cards.ts";
import { score, STEPS } from "../shared/match.ts";
import { CLOSE_BANNED, CLOSE_REPLACED, type QueueIn, type QueueOut } from "../shared/protocol.ts";
import { sign, type Guest, type Pass } from "./auth.ts";
import { DAY, type Env } from "./env.ts";

interface Offer { id: string; partner: string; until: number; accepted: boolean; was: "waiting" | "oppo" }

interface Seat extends Guest {
  answers: string;
  /** idle: connected only. oppo: chatting with the bot, still findable. */
  state: "idle" | "waiting" | "oppo" | "offered" | "chatting";
  since: number;
  connected: number;
  mutedUntil: number;
  last?: string;
  offer?: Offer;
}

const OFFER_MS = 15_000;
const MUTE_MS = 60_000;
const SAME_PERSON_MS = 3 * 60_000;
const RETRY_MS = 20_000;
/** Background tabs may ping only once a minute, so allow two misses. */
const DEAD_MS = 150_000;

/**
 * One global object holds everyone who is online. JavaScript runs one step at a
 * time here, and pairing changes both people's state with no `await` between,
 * so nobody can be matched twice.
 */
export class Matchmaker extends DurableObject<Env> {
  private seats = new Map<string, { ws: WebSocket; seat: Seat }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS apart (a TEXT, b TEXT, until INTEGER, PRIMARY KEY (a, b)) WITHOUT ROWID",
    );
    // After hibernation, rebuild who is online from the open sockets.
    for (const ws of ctx.getWebSockets()) {
      const seat = ws.deserializeAttachment() as Seat | null;
      if (!seat) continue;
      const other = this.seats.get(seat.gid);
      if (!other || other.seat.connected < seat.connected) this.seats.set(seat.gid, { ws, seat });
    }
  }

  async fetch(req: Request) {
    const guest = JSON.parse(decodeURIComponent(req.headers.get("X-Guest")!)) as Guest;
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);

    const old = this.seats.get(guest.gid);
    if (old) {
      this.remove(guest.gid);
      old.ws.close(CLOSE_REPLACED, "Opened somewhere else");
    }
    const now = Date.now();
    const seat: Seat = { gid: guest.gid, name: guest.name, lang: guest.lang, answers: "", state: "idle", since: now, connected: now, mutedUntil: 0 };
    this.seats.set(seat.gid, { ws: server, seat });
    this.save(seat);
    return new Response(null, { status: 101, webSocket: client });
  }

  // Called by the Worker and by chat rooms.
  online() {
    return this.seats.size;
  }

  /** The signing key. Made once and kept in this object's private storage. */
  secret() {
    if (this.env.SESSION_SECRET) return this.env.SESSION_SECRET;
    let key = this.ctx.storage.kv.get<string>("secret");
    if (!key) {
      key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      this.ctx.storage.kv.put("secret", key);
    }
    return key;
  }

  keepApart(a: string, b: string, ms = 30 * DAY) {
    const [x, y] = a < b ? [a, b] : [b, a];
    this.ctx.storage.sql.exec(
      "INSERT INTO apart VALUES (?, ?, ?) ON CONFLICT (a, b) DO UPDATE SET until = max(until, excluded.until)",
      x, y, Date.now() + ms,
    );
  }

  kick(gid: string) {
    const entry = this.seats.get(gid);
    if (!entry) return;
    this.remove(gid);
    entry.ws.close(CLOSE_BANNED, "Banned");
  }

  tidy() {
    this.ctx.storage.sql.exec("DELETE FROM apart WHERE until < ?", Date.now());
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const gid = (ws.deserializeAttachment() as Seat | null)?.gid;
    const entry = gid ? this.seats.get(gid) : undefined;
    // Not the current socket for this guest: tell that tab, rather than ignoring it.
    if (!entry || entry.ws !== ws) return ws.close(CLOSE_REPLACED, "Opened somewhere else");
    if (typeof raw !== "string" || raw.length > 300) return;
    let m: QueueIn;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const { seat } = entry;
    const now = Date.now();
    const hadOffer = seat.offer !== undefined;

    if (m.t === "find" || m.t === "oppo") {
      if (!validAnswers(m.answers)) return;
      if (seat.offer) this.cancelOffer(seat, "nobody");
      if (seat.state === "chatting" && seat.last) this.keepApart(seat.gid, seat.last, SAME_PERSON_MS);
      // Moving between waiting and Oppo keeps your place in the queue.
      if (seat.state !== "waiting" && seat.state !== "oppo") seat.since = now;
      seat.answers = m.answers;
      seat.state = m.t === "find" ? "waiting" : "oppo";
      seat.mutedUntil = 0;
      this.save(seat);
      if (m.t === "find") this.send(seat.gid, { t: "searching", online: this.seats.size });
      await this.run(hadOffer ? undefined : seat.gid);
    } else if (m.t === "idle") {
      if (seat.offer) this.cancelOffer(seat, "nobody");
      if (seat.state === "chatting" && seat.last) this.keepApart(seat.gid, seat.last, SAME_PERSON_MS);
      seat.state = "idle";
      this.save(seat);
      if (hadOffer) await this.run();
    } else if (m.t === "accept" && seat.offer?.id === m.id) {
      seat.offer.accepted = true;
      this.save(seat);
      const other = this.seats.get(seat.offer.partner)?.seat;
      if (other?.offer?.id === m.id && other.offer.accepted) await this.pair(seat, other);
    } else if (m.t === "decline" && seat.offer?.id === m.id) {
      this.cancelOffer(seat, "seat");
      await this.run();
    }
  }

  async webSocketClose(ws: WebSocket) {
    const gid = (ws.deserializeAttachment() as Seat | null)?.gid;
    if (gid && this.seats.get(gid)?.ws === ws) {
      const hadOffer = this.seats.get(gid)?.seat.offer !== undefined;
      this.remove(gid);
      if (hadOffer) await this.run();
    }
  }

  webSocketError(ws: WebSocket) {
    return this.webSocketClose(ws);
  }

  async alarm() {
    const now = Date.now();
    for (const { seat } of [...this.seats.values()]) {
      if (seat.offer && seat.offer.until <= now) this.cancelOffer(seat, "undecided");
    }
    await this.run();
  }

  /** Try to match one person, or everyone who can be matched. */
  private async run(only?: string) {
    const now = Date.now();
    const free = [...this.seats.values()]
      .filter((e) => this.findable(e.seat, now) && this.alive(e.ws, e.seat, now))
      .map((e) => e.seat)
      .sort((x, y) => x.since - y.since);

    const pairs: [Seat, Seat][] = [];
    for (const me of only ? free.filter((s) => s.gid === only) : free) {
      if (!this.findable(me, now)) continue;
      const avoid = this.avoiding(me.gid, now);
      let best: Seat | undefined;
      let bestScore = -1;
      for (const other of free) {
        if (!this.findable(other, now) || avoid.has(other.gid)) continue;
        let s = score(me, other, now);
        if (s < 0) continue;
        if (other.state === "waiting") s += 100; // Don't interrupt an Oppo chat if someone is simply waiting.
        if (s > bestScore) [best, bestScore] = [other, s];
      }
      if (!best) continue;
      if (me.state === "oppo" || best.state === "oppo") this.offer(me, best, now);
      else {
        me.state = best.state = "chatting";
        pairs.push([me, best]);
      }
    }
    for (const [a, b] of pairs) await this.pair(a, b);
    await this.schedule();
  }

  /** Someone chatting with Oppo is asked first, so their chat never vanishes. */
  private offer(a: Seat, b: Seat, now: number) {
    const id = crypto.randomUUID();
    for (const [me, them] of [[a, b], [b, a]]) {
      const was = me.state as "waiting" | "oppo";
      me.offer = { id, partner: them.gid, until: now + OFFER_MS, accepted: was === "waiting", was };
      this.send(me.gid, was === "oppo" ? { t: "offer", id, name: them.name, ms: OFFER_MS } : { t: "holding" });
    }
    for (const s of [a, b]) {
      s.state = "offered";
      this.save(s);
    }
  }

  /** Whoever turned it down, or never answered, is left alone for a minute. */
  private cancelOffer(seat: Seat, mute: "seat" | "undecided" | "nobody") {
    const offer = seat.offer;
    if (!offer) return;
    const other = this.seats.get(offer.partner)?.seat;
    for (const s of other?.offer?.id === offer.id ? [seat, other] : [seat]) {
      const { was, accepted } = s.offer!;
      s.state = was;
      s.offer = undefined;
      if (was === "oppo" && ((mute === "seat" && s === seat) || (mute === "undecided" && !accepted))) s.mutedUntil = Date.now() + MUTE_MS;
      this.save(s);
      this.send(s.gid, was === "oppo" ? { t: "offer_gone" } : { t: "searching", online: this.seats.size });
    }
  }

  private async pair(a: Seat, b: Seat) {
    const diff = differences(a.answers, b.answers);
    const prompt = diff.length ? AXES[diff[Math.floor(Math.random() * diff.length)]].prompt : AGREE_PROMPT;
    for (const [me, them] of [[a, b], [b, a]]) {
      me.state = "chatting";
      me.offer = undefined;
      me.last = them.gid;
      this.save(me);
    }
    const room = crypto.randomUUID();
    const pass = (me: Seat, them: Seat): Pass => ({ room, gid: me.gid, name: me.name, partnerGid: them.gid, partnerName: them.name });
    const ttl = 6 * 3_600_000;
    const [ta, tb] = await Promise.all([
      sign(this.secret(), "pass", pass(a, b), ttl),
      sign(this.secret(), "pass", pass(b, a), ttl),
    ]);
    this.send(a.gid, { t: "matched", token: ta, partner: b.name, partnerAnswers: b.answers, prompt });
    this.send(b.gid, { t: "matched", token: tb, partner: a.name, partnerAnswers: a.answers, prompt });
  }

  /** Wake only when waiting longer could change the result. */
  private async schedule() {
    const now = Date.now();
    const times: number[] = [];
    const open = [...this.seats.values()].map((e) => e.seat).filter((s) => s.state === "waiting" || s.state === "oppo");
    if (open.length > 1) {
      for (const s of open) {
        for (const step of STEPS) if (s.since + step > now) times.push(s.since + step);
        if (s.mutedUntil > now) times.push(s.mutedUntil);
      }
      times.push(now + RETRY_MS);
    }
    for (const { seat } of this.seats.values()) if (seat.offer) times.push(seat.offer.until);
    if (times.length) await this.ctx.storage.setAlarm(Math.max(now + 50, Math.min(...times) + 20));
  }

  private findable = (s: Seat, now: number) => s.state === "waiting" || (s.state === "oppo" && s.mutedUntil <= now);

  private alive(ws: WebSocket, seat: Seat, now: number) {
    const ping = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
    if (now - Math.max(ping, seat.connected) < DEAD_MS) return true;
    this.remove(seat.gid);
    ws.close(1001, "Timed out");
    return false;
  }

  private avoiding(gid: string, now: number) {
    const rows = this.ctx.storage.sql
      .exec<{ a: string; b: string }>("SELECT a, b FROM apart WHERE (a = ?1 OR b = ?1) AND until > ?2", gid, now)
      .toArray();
    return new Set(rows.map((r) => (r.a === gid ? r.b : r.a)));
  }

  private remove(gid: string) {
    const seat = this.seats.get(gid)?.seat;
    if (seat?.offer) this.cancelOffer(seat, "nobody");
    this.seats.delete(gid);
  }

  private save(seat: Seat) {
    this.seats.get(seat.gid)?.ws.serializeAttachment(seat);
  }

  private send(gid: string, m: QueueOut) {
    try {
      this.seats.get(gid)?.ws.send(JSON.stringify(m));
    } catch {
      // The socket is closing. webSocketClose cleans up.
    }
  }
}
