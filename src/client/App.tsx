import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AXES, deal, differences, flip, LANGS, picks, traits } from "../shared/cards.ts";
import { checkName, MAX_MESSAGE } from "../shared/moderation.ts";
import { REASONS, type EndReason, type Reason } from "../shared/protocol.ts";
import { unlockSound } from "./alert.ts";
import { api, useGame, type Game, type Line } from "./useGame.ts";

export function App() {
  const g = useGame();
  switch (g.screen) {
    case "home": return <Home g={g} />;
    case "name": return <NameForm g={g} />;
    case "cards": return <Cards g={g} />;
    case "search": return <Search g={g} />;
    case "oppo": return <OppoChat g={g} />;
    case "chat": return <LiveChat g={g} />;
    case "stopped": return <Stopped g={g} />;
  }
}

const people = (n: number) => (n === 1 ? "1 person is here now" : `${n.toLocaleString()} people are here now`);

/** 15:30 UTC is 9 PM in India. Shown in the visitor's own time. */
function oppositeHour() {
  const d = new Date();
  d.setUTCHours(15, 30, 0, 0);
  const now = Date.now();
  const live = now >= d.getTime() && now < d.getTime() + 3_600_000;
  return live ? "It's Opposite Hour, the busiest time of the day." : `Busiest time: Opposite Hour, daily at ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your time.`;
}

function Home({ g }: { g: Game }) {
  return (
    <main className="split home">
      <div className="half you"><h1 aria-label="Meet your opposite"><span className="word narrow">Meet your</span></h1></div>
      <div className="half them"><span className="word wide" aria-hidden="true">opposite</span></div>
      <div className="seam">
        <button className="big" disabled={!g.boot} onClick={() => { unlockSound(); g.go(g.boot?.name ? "cards" : "name"); }}>Start chatting</button>
      </div>
      <div className="foot">
        <ol>
          <li>Answer 3 quick questions</li>
          <li>We find someone who chose the opposite</li>
          <li>Chat and change their mind</li>
        </ol>
        <p>
          {g.bootFailed ? <>Can't reach the site. <button className="link" onClick={() => void g.loadBoot()}>Try again</button></>
            : g.online > 0 ? people(g.online) : g.boot ? oppositeHour() : "\u00a0"}
        </p>
        <nav><a href="/rules">Rules</a><a href="/privacy">Privacy</a></nav>
      </div>
    </main>
  );
}

const reversed = (s: string) =>
  ("Segmenter" in Intl ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s]).reverse().join("");

const browserLang = () => navigator.languages.map((l) => l.slice(0, 2)).find((l) => l in LANGS) ?? "en";

function NameForm({ g }: { g: Game }) {
  const [name, setName] = useState(g.boot?.name ?? "");
  const [lang, setLang] = useState(g.boot?.lang ?? browserLang());
  const [adult, setAdult] = useState(false);
  const [check, setCheck] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const siteKey = g.boot?.siteKey ?? "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    unlockSound();
    const tidy = checkName(name);
    if (!tidy) return setError("Use 2 to 20 letters or numbers, with at least one letter. Keep it clean.");
    if (!adult) return setError("You need to be 18 or older to use this site.");
    if (siteKey && !check) return setError("Wait for the human check to finish, then try again.");
    setBusy(true);
    setError("");
    try {
      const { ok, data } = await api<{ name: string; lang: string; error?: string }>("/api/session", { name: tidy, lang, adult, check });
      if (ok) return g.signedIn(data.name, data.lang);
      setAttempt((n) => n + 1);
      setCheck("");
      if (data.error === "banned") return void g.loadBoot();
      setError(
        data.error === "name" ? "That nickname can't be used. Try another."
          : data.error === "check" ? "The human check didn't pass. Try it again."
            : data.error === "slow_down" ? "Too many tries from your network. Wait a minute."
              : "Something broke on our side. Try again in a moment.",
      );
    } catch {
      setError("Can't reach the site. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="split naming">
      <form className="half you" onSubmit={submit}>
        <label className="field">What should we call you?
          <input autoFocus value={name} maxLength={20} autoComplete="off" spellCheck={false} placeholder="A nickname" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">Chat language
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            {Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="tick"><input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
          <span>I'm 18 or older and I'll follow the <a href="/rules" target="_blank">rules</a></span>
        </label>
        {siteKey && <Turnstile key={attempt} siteKey={siteKey} onToken={setCheck} />}
        <p className="error" role="alert">{error}</p>
        <button className="big" disabled={busy}>{busy ? "One moment" : "Continue"}</button>
      </form>
      <div className="half them" aria-hidden="true">
        <p>Your exact opposite would be</p>
        <span className="word mirror">{reversed(name.trim()) || "?"}</span>
      </div>
    </main>
  );
}

declare global {
  interface Window { turnstile?: { render(el: HTMLElement, o: object): string; remove(id: string): void } }
}

function Turnstile({ siteKey, onToken }: { siteKey: string; onToken(t: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    const render = () => {
      if (!gone && box.current) id = window.turnstile!.render(box.current, {
        sitekey: siteKey, callback: onToken, "expired-callback": () => onToken(""), "error-callback": () => setFailed(true),
      });
    };
    if (window.turnstile) render();
    else {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.onload = render;
      s.onerror = () => setFailed(true);
      document.head.append(s);
    }
    return () => { gone = true; if (id) window.turnstile?.remove(id); };
  }, [siteKey, onToken]);
  return <><div ref={box} />{failed && <p className="error">The human check couldn't load. Turn off your ad blocker for this site, then refresh.</p>}</>;
}

const SEEN = "seen";
function dealFresh() {
  let seen: string[] = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN) ?? "[]"); } catch { /* storage is off */ }
  const hand = deal(seen);
  // Remember the last 8 rounds, so each list still has unseen questions left.
  try { localStorage.setItem(SEEN, JSON.stringify([...seen, ...hand.map((q, i) => `${i}.${q}`)].slice(-8 * hand.length))); } catch { /* storage is off */ }
  return hand;
}

function Cards({ g }: { g: Game }) {
  const [hand, setHand] = useState<number[]>([]);
  const [sides, setSides] = useState("");
  const [chosen, setChosen] = useState<"a" | "b" | null>(null);
  const dealt = useRef(false);
  useEffect(() => {
    if (dealt.current) return;
    dealt.current = true;
    setHand(dealFresh());
  }, []);
  if (!hand.length) return <main className="cards" />;

  const at = Math.min(sides.length, hand.length - 1);
  const card = AXES[at].questions[hand[at]];

  function choose(side: "a" | "b") {
    if (chosen) return;
    unlockSound();
    setChosen(side);
    // Long enough to see your side win.
    setTimeout(() => {
      const all = sides + side;
      if (all.length === hand.length) return g.start(hand.map((q, i) => `${q}${all[i]}`).join("-"));
      setSides(all);
      setChosen(null);
    }, 420);
  }

  return (
    <main className="cards">
      <header>
        <div className="bar">
          <button className="link" onClick={() => (sides ? setSides(sides.slice(0, -1)) : g.go("name"))}>Back</button>
          <span>{at + 1} of {hand.length}</span>
        </div>
        <div className="steps" aria-hidden="true">{hand.map((_, i) => <i key={i} className={i <= at ? "on" : ""} />)}</div>
        <h1 aria-live="polite">{card.ask}</h1>
        <p>Tap the one that's more like you.</p>
      </header>
      <div className={`sides ${chosen ? `${chosen}-wins` : ""}`}>
        <button className="half you" onClick={() => choose("a")}><span className="word">{card.a}</span></button>
        <span className="or" aria-hidden="true">or</span>
        <button className="half them" onClick={() => choose("b")}><span className="word">{card.b}</span></button>
      </div>
    </main>
  );
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function Search({ g }: { g: Game }) {
  const waited = useNow(500) - g.searchStart;
  const long = waited > 15_000 && !g.holding;
  const alone = g.online <= 1;
  return (
    <main className="split search">
      <div className="half you"><p>You chose</p><ul>{picks(g.answers).map((p) => <li key={p}>{p}</li>)}</ul></div>
      <div className="half them"><p>We're looking for</p><ul>{traits(flip(g.answers)).map((t) => <li key={t}>{t}</li>)}</ul></div>
      <section className="panel" aria-live="polite">
        {g.offline ? <><h1>Reconnecting</h1><p>Your connection dropped. You'll rejoin the queue by itself.</p></>
          : g.holding ? <><h1>Found someone</h1><p>They're finishing another chat. This takes up to 15 seconds.</p></>
            : long ? (
              <>
                <h1>{alone ? "You're the first one here" : "Still looking"}</h1>
                <p>Keep this tab open and we'll ring when your opposite arrives. {oppositeHour()}</p>
                <button className="big" onClick={g.meetOppo}>Chat with Oppo, our AI</button>
                <p className="small">Oppo disagrees with everything you picked. You stay in the queue, and we'll ask before switching you.</p>
                <p>Or do nothing, and we'll keep looking.</p>
              </>
            ) : <><h1>Finding your opposite</h1><p>{alone ? "Checking who's around." : people(g.online)}</p><div className="pulse" /></>}
        <button className="link" onClick={g.quit}>Stop looking</button>
      </section>
    </main>
  );
}

function Bubbles({ lines, name, children }: { lines: Line[]; name: string; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  return (
    <div className="lines" ref={box} role="log" aria-label={`Chat with ${name}`} tabIndex={0}
      onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; }}>
      {lines.map((l) => (
        <div key={`${l.mine}${l.id}`} className={`line ${l.mine ? "mine" : "theirs"} ${l.state ?? ""}`}>
          <span className="sr">{l.mine ? "You" : name}: </span>
          <p dir="auto">{l.text}</p>
          {l.note && <small role="alert">{l.note}</small>}
        </div>
      ))}
      {children}
    </div>
  );
}

function Composer({ onSend, onType, disabled, placeholder }: { onSend(t: string): void; onType?(): void; disabled?: boolean; placeholder: string }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);
  const send = () => {
    const t = text.trim();
    if (!t || disabled) return;
    onSend(t);
    setText("");
    input.current?.focus();
  };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={input} rows={1} dir="auto" value={text} maxLength={MAX_MESSAGE} placeholder={placeholder} aria-label="Message"
        onChange={(e) => { setText(e.target.value); if (e.target.value) onType?.(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <button disabled={disabled || !text.trim()}>Send</button>
    </form>
  );
}

const Versus = ({ mine, theirs, name }: { mine: string; theirs: string; name: string }) => {
  const diff = differences(mine, theirs);
  if (!diff.length) return null;
  return (
    <ul className="versus" aria-label="Where you disagree">
      <li className="key"><span>You</span><span>{name}</span></li>
      {diff.map((i) => <li key={i}><span>{traits(mine)[i]}</span><span>{traits(theirs)[i]}</span></li>)}
    </ul>
  );
};

const ENDED: Record<EndReason, (name: string) => string> = {
  left: (n) => `${n} has left the chat.`,
  noshow: (n) => `${n} didn't make it.`,
  removed: () => "You were removed from this chat for repeated bad language.",
  underage: () => "This site is for adults only, so the chat has ended.",
  reported: (n) => `Report sent. You won't be matched with ${n} again.`,
  blocked: (n) => `Blocked. You won't be matched with ${n} again.`,
};

function LiveChat({ g }: { g: Game }) {
  const c = g.chat!;
  const menu = useRef<HTMLDialogElement>(null);
  const settled = c.ended === "reported" || c.ended === "blocked";
  return (
    <main className="chat">
      <header>
        <div className="who"><h1>{c.partner}</h1>
          <span>{c.ended ? "Chat over" : g.offline ? "Reconnecting" : c.link === "joining" ? "Joining" : c.link === "away" ? "Lost connection, waiting 15 seconds" : c.typing ? "Typing" : "Online"}</span>
        </div>
        {!settled && <button className="quiet" onClick={() => menu.current?.showModal()}>Report</button>}
        <button className="quiet strong" onClick={g.next}>Next person</button>
      </header>
      <Versus mine={g.answers} theirs={c.partnerAnswers} name={c.partner} />
      <Bubbles lines={c.lines} name={c.partner}>
        {!c.lines.length && <div className="opener"><p>{c.prompt}</p><small>{c.partner} picked: {picks(c.partnerAnswers).join(", ")}</small></div>}
      </Bubbles>
      {c.ended ? (
        <div className="over" role="status">
          <p>{ENDED[c.ended](c.partner)}</p>
          <div><button className="big" onClick={g.next}>Meet someone else</button><button className="link" onClick={g.quit}>Leave</button></div>
        </div>
      ) : <Composer onSend={g.say} onType={g.typing} placeholder={`Disagree with ${c.partner}`} />}

      <dialog ref={menu} onClick={(e) => e.target === menu.current && menu.current.close()} aria-labelledby="report-title">
        <h2 id="report-title">What did {c.partner} do wrong?</h2>
        <p>Choosing a reason ends the chat and sends us a copy of it.</p>
        {(Object.entries(REASONS) as [Reason, string][]).map(([k, label]) => (
          <button key={k} className="row" onClick={() => { if (g.report(k)) menu.current?.close(); }}>{label}</button>
        ))}
        {c.reportFailed && <p className="error" role="alert">The report didn't go through. Try again.</p>}
        <div className="pair">
          <button className="quiet" onClick={() => { if (g.block()) menu.current?.close(); }}>Block without reporting</button>
          <button className="link" onClick={() => menu.current?.close()}>Cancel</button>
        </div>
      </dialog>
      {c.reportFailed && !menu.current?.open && <p className="toast" role="alert">The report didn't go through. Try again.</p>}
    </main>
  );
}

function OppoChat({ g }: { g: Game }) {
  const o = g.oppo!;
  const now = useNow(1_000);
  return (
    <main className="chat">
      <header>
        <div className="who"><h1>Oppo <b className="ai">AI</b></h1>
          <span>{o.left === null ? "Not a person. You're still in the queue." : `${o.left} messages left today. You're still in the queue.`}</span>
        </div>
        <button className="quiet strong" onClick={g.keepWaiting}>Leave Oppo</button>
      </header>
      {g.offer ? (
        <div className="offer" role="alert">
          <p><strong>A real person is here.</strong> Switch to {g.offer.name}? {Math.min(15, Math.max(0, Math.ceil((g.offer.until - now) / 1_000)))}s</p>
          <div><button className="big" onClick={() => g.answerOffer(true)}>Switch now</button><button className="link" onClick={() => g.answerOffer(false)}>Not now</button></div>
        </div>
      ) : <Versus mine={g.answers} theirs={flip(g.answers)} name="Oppo" />}
      <Bubbles lines={o.lines} name="Oppo, an AI">{o.thinking && <p className="opener thinking">Oppo is thinking</p>}</Bubbles>
      {o.closed ? (
        <div className="over" role="status"><p>{o.closed}</p><div><button className="big" onClick={g.keepWaiting}>Keep waiting</button></div></div>
      ) : <Composer onSend={(t) => void g.sayToOppo(t)} disabled={o.thinking} placeholder="Argue with Oppo" />}
    </main>
  );
}

function Stopped({ g }: { g: Game }) {
  return (
    <main className="stopped">
      {g.stopped === "banned" ? (
        <><h1>You can't chat right now</h1><p>You broke the <a href="/rules">rules</a>, or said you're under 18. Bans last 24 hours.</p>
          {g.boot?.contact && <p>Think this is a mistake? Write to <a href={`mailto:${g.boot.contact}`}>{g.boot.contact}</a>.</p>}</>
      ) : (
        <><h1>Open in another tab</h1><p>You can only be in one place at a time, so this tab was paused.</p>
          <button className="big" onClick={() => location.reload()}>Use this tab</button></>
      )}
    </main>
  );
}
