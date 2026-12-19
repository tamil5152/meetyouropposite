import { useCallback, useEffect, useRef, useState } from "react";
import { passed, picks as picked } from "../shared/cards.ts";
import type { Refusal } from "../shared/moderation.ts";
import { CLOSE_BANNED, CLOSE_REPLACED, type Boot, type ChatMessage, type EndReason, type QueueOut, type Reason, type RoomOut } from "../shared/protocol.ts";
import { ring } from "./alert.ts";
import { LiveSocket } from "./socket.ts";

export type Screen = "home" | "name" | "cards" | "search" | "oppo" | "chat" | "stopped";
export interface Line extends ChatMessage { state?: "sending" | "refused"; note?: string }
export interface Chat {
  partner: string;
  partnerAnswers: string;
  prompt: string;
  lines: Line[];
  link: "joining" | "here" | "away";
  typing: boolean;
  ended?: EndReason;
  reportFailed?: boolean;
}
export interface Oppo { lines: Line[]; thinking: boolean; left: number | null; closed?: string }
export interface Offer { id: string; name: string; until: number }

const REFUSED: Record<Refusal | "slow", string> = {
  link: "Not sent. Links aren't allowed here.",
  contact: "Not sent. Keep phone numbers and email addresses private.",
  language: "Not sent. That language isn't allowed here.",
  minor: "Not sent. This site is for adults only.",
  empty: "Not sent. The message was empty.",
  slow: "Not sent. Wait a few seconds, then try again.",
};

const RESUME = "chat3";
const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* storage is off */ } },
};

export async function api<T>(path: string, body?: object): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  return { ok: res.ok, status: res.status, data: (await res.json()) as T };
}

export function useGame() {
  const [screen, setScreen] = useState<Screen>("home");
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootFailed, setBootFailed] = useState(false);
  const [online, setOnline] = useState(0);
  const [answers, setAnswers] = useState("");
  const [searchStart, setSearchStart] = useState(0);
  const [holding, setHolding] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [chat, setChat] = useState<Chat | null>(null);
  const [oppo, setOppo] = useState<Oppo | null>(null);
  const [offline, setOffline] = useState(false);
  const [stopped, setStopped] = useState<"banned" | "replaced">("replaced");

  const queue = useRef<LiveSocket>(undefined);
  const room = useRef<LiveSocket>(undefined);
  /** What the matchmaker should think we're doing. Sent again after a reconnect. */
  const want = useRef<{ t: "find" | "oppo"; answers: string } | { t: "idle" }>({ t: "idle" });
  const typingOff = useRef<number>(undefined);
  const typingSent = useRef(0);

  const halt = useCallback((why: "banned" | "replaced") => {
    queue.current?.close();
    room.current?.close();
    queue.current = room.current = undefined;
    store.set(RESUME, null);
    setStopped(why);
    setScreen("stopped");
  }, []);

  const loadBoot = useCallback(async () => {
    try {
      const { ok, data } = await api<Boot>("/api/boot");
      if (!ok) throw new Error("boot");
      setBoot(data);
      setOnline(data.online);
      setBootFailed(false);
      if (data.banned) halt("banned");
      return data;
    } catch {
      setBootFailed(true);
      return null;
    }
  }, [halt]);

  const closeRoom = useCallback((tell = true) => {
    if (tell) room.current?.send({ t: "leave" });
    room.current?.close();
    room.current = undefined;
    store.set(RESUME, null);
  }, []);

  const ask = useCallback((m: typeof want.current) => {
    want.current = m;
    queue.current?.send(m);
  }, []);

  const search = useCallback((picks: string) => {
    closeRoom();
    setChat(null);
    setOppo(null);
    setOffer(null);
    setHolding(false);
    setSearchStart(Date.now());
    setScreen("search");
    ask({ t: "find", answers: picks });
  }, [ask, closeRoom]);

  const enterRoom = useCallback((token: string, info: Pick<Chat, "partner" | "partnerAnswers" | "prompt">, picks: string) => {
    want.current = { t: "idle" };
    room.current?.close();
    store.set(RESUME, JSON.stringify({ token, info, picks }));
    setOppo(null);
    setOffer(null);
    setHolding(false);
    setChat({ ...info, lines: [], link: "joining", typing: false });
    setScreen("chat");

    const live: LiveSocket = new LiveSocket("/api/room", ["opposite", token], {
      open: () => {},
      drop: (code, tries) => {
        if (code === CLOSE_REPLACED) return false;
        if (tries > 5) {
          setChat((c) => c && { ...c, ended: c.ended ?? "left" });
          store.set(RESUME, null);
          return false;
        }
        return true;
      },
      message: (raw) => {
        const m = raw as RoomOut;
        if (m.t === "ended" && m.why === "noshow") return search(picks);
        if (m.t === "ended") store.set(RESUME, null);
        if (m.t === "msg" && !m.message.mine && document.hidden) ring(`${info.partner} replied`);
        if (m.t === "typing") {
          clearTimeout(typingOff.current);
          typingOff.current = window.setTimeout(() => setChat((c) => c && { ...c, typing: false }), 3_500);
        }
        setChat((c) => {
          if (!c) return c;
          switch (m.t) {
            case "ready": {
              const known = new Set(m.history.map((l) => l.id));
              const pending = c.lines.filter((l) => l.state && !known.has(l.id));
              for (const l of pending) if (l.state === "sending") live.send({ t: "msg", id: l.id, text: l.text });
              return { ...c, lines: [...m.history, ...pending], link: m.partnerHere ? "here" : c.link };
            }
            case "msg": {
              const at = c.lines.findIndex((l) => l.id === m.message.id && l.mine === m.message.mine);
              const lines = at < 0 ? [...c.lines, m.message] : c.lines.with(at, m.message);
              return { ...c, lines, typing: m.message.mine ? c.typing : false };
            }
            case "refused":
              return { ...c, lines: c.lines.map((l) => (l.id === m.id && l.mine ? { ...l, state: "refused", note: REFUSED[m.why] } : l)) };
            case "typing": return { ...c, typing: true };
            case "presence": return { ...c, link: m.here ? "here" : "away", typing: false };
            case "ended": return { ...c, ended: m.why, typing: false, reportFailed: false };
            case "report_failed": return { ...c, reportFailed: true };
          }
        });
      },
    });
    room.current = live;
  }, [search]);

  const connect = useCallback((picks: string) => {
    if (queue.current) return;
    queue.current = new LiveSocket("/api/queue", [], {
      open: () => {
        setOffline(false);
        queue.current?.send(want.current);
      },
      drop: (code, tries) => {
        if (code === CLOSE_REPLACED || code === CLOSE_BANNED) {
          halt(code === CLOSE_BANNED ? "banned" : "replaced");
          return false;
        }
        setOffline(true);
        setOffer(null);
        setHolding(false);
        // The browser hides why a socket was refused, so ask.
        if (tries === 2) void loadBoot().then((b) => {
          if (!b || b.banned || b.name) return;
          queue.current?.close();
          queue.current = undefined;
          setScreen("name");
        });
        return true;
      },
      message: (raw) => {
        const m = raw as QueueOut;
        switch (m.t) {
          case "searching": setOnline(m.online); setHolding(false); break;
          case "holding": setHolding(true); break;
          case "offer":
            setOffer({ id: m.id, name: m.name, until: Date.now() + m.ms });
            ring("Your opposite is here");
            break;
          case "offer_gone": setOffer(null); break;
          case "matched":
            ring("Your opposite is here");
            enterRoom(m.token, { partner: m.partner, partnerAnswers: m.partnerAnswers, prompt: m.prompt }, picks);
        }
      },
    });
  }, [enterRoom, halt, loadBoot]);

  // First load: pick a chat back up after a refresh.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void loadBoot().then((b) => {
      const saved = store.get(RESUME);
      if (!b?.name || b.banned || !saved) return;
      const { token, info, picks } = JSON.parse(saved);
      setAnswers(picks);
      connect(picks);
      enterRoom(token, info, picks);
    });
  }, [loadBoot, connect, enterRoom]);

  useEffect(() => {
    if (screen !== "home" && screen !== "search") return;
    const id = setInterval(() => {
      if (!document.hidden) api<{ online: number }>("/api/online").then((r) => r.ok && setOnline(r.data.online), () => {});
    }, 20_000);
    return () => clearInterval(id);
  }, [screen]);

  return {
    screen, boot, bootFailed, online, answers, searchStart, holding, offer, chat, oppo, offline, stopped, loadBoot,
    go: setScreen,

    signedIn(name: string, lang: string) {
      setBoot((b) => b && { ...b, name, lang });
      setScreen("cards");
    },

    start(picks: string) {
      setAnswers(picks);
      // Reconnect so the matchmaker sees a changed name, language or set of answers.
      queue.current?.close();
      queue.current = undefined;
      search(picks);
      connect(picks);
    },

    /** Every new person starts with three new questions. */
    next() {
      closeRoom();
      ask({ t: "idle" });
      setChat(null);
      setOppo(null);
      setOffer(null);
      setScreen("cards");
    },

    quit() {
      closeRoom();
      queue.current?.close();
      queue.current = undefined;
      want.current = { t: "idle" };
      setChat(null);
      setOppo(null);
      setOffer(null);
      setScreen("home");
    },

    say(text: string) {
      const line: Line = { id: crypto.randomUUID(), mine: true, text, at: Date.now(), state: "sending" };
      setChat((c) => c && { ...c, lines: [...c.lines, line] });
      room.current?.send({ t: "msg", id: line.id, text });
    },

    typing() {
      if (Date.now() - typingSent.current < 2_500) return;
      typingSent.current = Date.now();
      room.current?.send({ t: "typing" });
    },

    block: () => room.current?.send({ t: "block" }) ?? false,
    report: (reason: Reason) => room.current?.send({ t: "report", reason }) ?? false,

    meetOppo() {
      const i = Math.floor(Math.random() * picked(answers).length);
      const hello = `I'm Oppo, an AI. You picked "${picked(answers)[i]}" over "${passed(answers)[i]}". I would never. Go on, change my mind.`;
      setOppo({ lines: [{ id: "hello", mine: false, text: hello, at: Date.now() }], thinking: false, left: null });
      setScreen("oppo");
      ask({ t: "oppo", answers });
    },

    async sayToOppo(text: string) {
      if (!oppo || oppo.thinking) return;
      const line: Line = { id: crypto.randomUUID(), mine: true, text, at: Date.now() };
      const turns = [...oppo.lines.filter((l) => !l.state), line].map(({ mine, text }) => ({ mine, text }));
      setOppo({ ...oppo, lines: [...oppo.lines, line], thinking: true });
      const fail = (note: string) =>
        setOppo((o) => o && { ...o, thinking: false, lines: o.lines.map((l) => (l.id === line.id ? { ...l, state: "refused", note } : l)) });
      try {
        const { status, data } = await api<{ text?: string; left?: number; limit?: string; refused?: Refusal; error?: string }>("/api/oppo", { answers, turns });
        if (data.refused) fail(REFUSED[data.refused]);
        else if (data.text !== undefined) {
          const reply: Line = { id: crypto.randomUUID(), mine: false, text: data.text, at: Date.now() };
          setOppo((o) => o && { ...o, thinking: false, left: data.left!, lines: [...o.lines, reply], closed: data.left === 0 ? LIMIT.guest : undefined });
        } else if (data.limit) {
          fail("Not sent.");
          setOppo((o) => o && { ...o, closed: LIMIT[data.limit as "guest" | "day"] });
        } else if (status === 429) fail(REFUSED.slow);
        else fail("Not sent. Oppo isn't answering right now. You're still in the queue for a person.");
      } catch {
        fail("Not sent. Check your connection and try again.");
      }
    },

    keepWaiting() {
      setOppo(null);
      setOffer(null);
      setScreen("search");
      ask({ t: "find", answers });
    },

    answerOffer(yes: boolean) {
      if (!offer) return;
      queue.current?.send({ t: yes ? "accept" : "decline", id: offer.id });
      if (!yes) setOffer(null);
    },
  };
}

const LIMIT = {
  guest: "That's all of Oppo's messages for today. You're still in the queue for a person.",
  day: "Oppo has talked too much today and is resting until tomorrow. You're still in the queue for a person.",
};

export type Game = ReturnType<typeof useGame>;
