import { DurableObject } from "cloudflare:workers";
import { checkMessage } from "../shared/moderation.ts";
import { CLOSE_REPLACED, REASONS, type ChatMessage, type EndReason, type RoomIn, type RoomOut } from "../shared/protocol.ts";
import type { Pass } from "./auth.ts";
import { ban, DAY, matchmaker, type Env } from "./env.ts";

interface Member { name: string; dev?: string; joined: boolean; goneAt?: number; strikes: number; reported?: boolean }
interface Meta { room: string; started: number; ended?: number; members: Record<string, Member> }
interface Tag { gid: string; connected: number }

const JOIN_MS = 12_000;
const RECONNECT_MS = 15_000;
/** After a chat ends, keep it this long so it can still be reported. Then erase it. */
const KEEP_MS = 10 * 60_000;
const MAX_STRIKES = 3;
const REPORTS_TO_BAN = 3;

/** One object per pair. Messages live only here, unless the chat is reported. */
export class ChatRoom extends DurableObject<Env> {
  private meta?: Meta;
  private recent = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.meta = ctx.storage.kv.get<Meta>("meta");
  }

  async fetch(req: Request) {
    const pass = JSON.parse(decodeURIComponent(req.headers.get("X-Pass")!)) as Pass;
    const dev = req.headers.get("X-Device")!;
    const now = Date.now();
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS msgs (n INTEGER PRIMARY KEY, id TEXT, gid TEXT, text TEXT, at INTEGER)");
    this.meta ??= {
      room: pass.room,
      started: now,
      members: {
        [pass.gid]: { name: pass.name, joined: false, strikes: 0 },
        [pass.partnerGid]: { name: pass.partnerName, joined: false, strikes: 0 },
      },
    };
    const me = this.meta.members[pass.gid];
    if (!me) return new Response("Not in this chat", { status: 403 });

    const { 0: client, 1: server } = new WebSocketPair();
    for (const old of this.sockets(pass.gid)) old.close(CLOSE_REPLACED, "Opened somewhere else");
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ gid: pass.gid, connected: now } satisfies Tag);
    Object.assign(me, { dev, joined: true, goneAt: undefined });
    this.saveMeta();

    const partnerHere = this.sockets(pass.partnerGid).length > 0;
    this.send(pass.gid, { t: "ready", history: this.history(pass.gid), partnerHere });
    if (this.meta.ended) this.send(pass.gid, { t: "ended", why: "left" });
    else if (partnerHere) this.send(pass.partnerGid, { t: "presence", here: true });
    else if (!this.meta.members[pass.partnerGid].joined) await this.ctx.storage.setAlarm(now + JOIN_MS);

    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "opposite" } });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const { gid } = ws.deserializeAttachment() as Tag;
    const meta = this.meta;
    if (!meta || typeof raw !== "string" || raw.length > 4_000) return;
    let m: RoomIn;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const them = Object.keys(meta.members).find((g) => g !== gid)!;

    // Reporting and blocking still work after the other person leaves.
    if (m.t === "report" && m.reason in REASONS) return this.report(gid, them, m.reason);
    if (m.t === "block") {
      await matchmaker(this.env).keepApart(gid, them);
      return this.end(gid, "blocked");
    }
    if (meta.ended) return;

    if (m.t === "leave") return this.end(gid, "left");
    if (m.t === "typing") {
      if (!this.tooFast(`${gid}:t`, 4, 5_000)) this.send(them, { t: "typing" });
      return;
    }
    if (m.t !== "msg" || typeof m.id !== "string" || m.id.length > 40) return;

    // A resend after a dropped connection: confirm it again, don't post it twice.
    const sql = this.ctx.storage.sql;
    const seen = sql.exec<{ text: string; at: number }>("SELECT text, at FROM msgs WHERE id = ? AND gid = ?", m.id, gid).toArray()[0];
    if (seen) return this.send(gid, { t: "msg", message: { id: m.id, mine: true, ...seen } });
    if (this.tooFast(gid, 8, 10_000)) return this.send(gid, { t: "refused", id: m.id, why: "slow" });

    const checked = checkMessage(m.text);
    if ("refused" in checked) {
      this.send(gid, { t: "refused", id: m.id, why: checked.refused });
      if (checked.refused === "minor") {
        await this.end(gid, "underage");
        await this.banMember(gid, "said they are under 18");
      } else if (checked.refused === "language") {
        meta.members[gid].strikes++;
        this.saveMeta();
        if (meta.members[gid].strikes >= MAX_STRIKES) await this.end(gid, "removed");
      }
      return;
    }
    const at = Date.now();
    sql.exec("INSERT INTO msgs (id, gid, text, at) VALUES (?, ?, ?, ?)", m.id, gid, checked.text, at);
    this.send(gid, { t: "msg", message: { id: m.id, mine: true, text: checked.text, at } });
    this.send(them, { t: "msg", message: { id: m.id, mine: false, text: checked.text, at } });
  }

  async webSocketClose(ws: WebSocket) {
    const { gid } = ws.deserializeAttachment() as Tag;
    const meta = this.meta;
    if (!meta || meta.ended || this.sockets(gid, ws).length) return;
    const them = Object.keys(meta.members).find((g) => g !== gid)!;
    meta.members[gid].goneAt = Date.now();
    this.saveMeta();
    this.send(them, { t: "presence", here: false });
    await this.ctx.storage.setAlarm(Date.now() + RECONNECT_MS);
  }

  webSocketError(ws: WebSocket) {
    return this.webSocketClose(ws);
  }

  async alarm() {
    const meta = this.meta;
    if (!meta || meta.ended) return this.erase();
    const now = Date.now();
    let next = Infinity;
    for (const [gid, m] of Object.entries(meta.members)) {
      const due = !m.joined ? meta.started + JOIN_MS : m.goneAt ? m.goneAt + RECONNECT_MS : Infinity;
      if (due <= now + 50) return this.end(gid, m.joined ? "left" : "noshow");
      next = Math.min(next, due);
    }
    if (next < Infinity) await this.ctx.storage.setAlarm(next);
  }

  /** `by` sees the real reason. Their partner only ever sees that they left. */
  private async end(by: string, why: EndReason) {
    const meta = this.meta;
    if (!meta) return;
    const them = Object.keys(meta.members).find((g) => g !== by)!;
    this.send(by, { t: "ended", why });
    if (!meta.ended) {
      this.send(them, { t: "ended", why: why === "noshow" ? "noshow" : "left" });
      meta.ended = Date.now();
      this.saveMeta();
      await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    }
  }

  private async report(by: string, against: string, reason: string) {
    const meta = this.meta!;
    const me = meta.members[by];
    const them = meta.members[against];
    if (me.reported) return this.end(by, "reported");
    me.reported = true;
    try {
      const now = Date.now();
      const transcript = this.history(by).map((m) => ({ from: m.mine ? "reporter" : "reported", text: m.text, at: m.at }));
      await this.env.DB.prepare("INSERT INTO reports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), meta.room, reason, by, me.dev!, against, them.dev ?? null, them.name, JSON.stringify(transcript), now)
        .run();
      this.saveMeta();
      await this.end(by, "reported");
      await matchmaker(this.env).keepApart(by, against);
      // Three different devices within a day is a pattern, not one bad chat.
      const row = await this.env.DB.prepare(
        "SELECT count(DISTINCT reporter_dev) AS n FROM reports WHERE offender_gid = ? AND created_at > ?",
      ).bind(against, now - DAY).first<{ n: number }>();
      if ((row?.n ?? 0) >= REPORTS_TO_BAN) await this.banMember(against, `${row!.n} reports in a day`);
    } catch (e) {
      console.error("report failed", e);
      if (!meta.ended) {
        me.reported = false;
        this.send(by, { t: "report_failed" });
      }
    }
  }

  private async banMember(gid: string, reason: string) {
    await ban(this.env, [gid, this.meta?.members[gid].dev], reason);
    await matchmaker(this.env).kick(gid);
  }

  private async erase() {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Chat over");
    this.meta = undefined;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private history(gid: string): ChatMessage[] {
    return this.ctx.storage.sql
      .exec<{ id: string; gid: string; text: string; at: number }>("SELECT id, gid, text, at FROM msgs ORDER BY n DESC LIMIT 100")
      .toArray()
      .reverse()
      .map((r) => ({ id: r.id, mine: r.gid === gid, text: r.text, at: r.at }));
  }

  private tooFast(key: string, limit: number, windowMs: number) {
    const now = Date.now();
    const times = (this.recent.get(key) ?? []).filter((t) => t > now - windowMs);
    if (times.length >= limit) return true;
    times.push(now);
    this.recent.set(key, times);
    return false;
  }

  private sockets(gid: string, except?: WebSocket) {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN && (ws.deserializeAttachment() as Tag | null)?.gid === gid);
  }

  private saveMeta() {
    this.ctx.storage.kv.put("meta", this.meta!);
  }

  private send(gid: string, m: RoomOut) {
    for (const ws of this.sockets(gid)) {
      try {
        ws.send(JSON.stringify(m));
      } catch {
        // Closing. webSocketClose handles it.
      }
    }
  }
}
