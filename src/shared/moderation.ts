export type Refusal = "link" | "contact" | "language" | "minor" | "empty";

// Slurs and sexual solicitation. Ordinary swearing is allowed on purpose.
// Add words in any language here: Latin-script words match whole words only.
const WORDS = [
  "nigger", "nigga", "faggot", "fag", "tranny", "kike", "spic", "chink", "paki", "retard", "wetback",
  "cunt", "whore", "slut", "rape", "rapist", "molest", "pedo", "pedophile", "cp",
  "kys", "kill yourself", "kill urself",
  "nude", "nudes", "send pic", "send pics", "sexting", "sext", "horny", "porn", "dick pic", "boobs", "pussy", "blowjob", "cam sex", "video sex",
  // Thanglish
  "punda", "pundai", "pundamavane", "otha", "ootha", "oththa", "thevdiya", "thevidiya", "thevidya", "thevdiya paiya", "koothi", "oombu", "okkala",
  // Hinglish
  "madarchod", "madarchot", "behenchod", "bhenchod", "bhosdike", "bhosdi", "chutiya", "gaand",
];
const SCRIPT_WORDS = ["புண்டை", "தேவடியா", "சுன்னி", "கூதி", "ஓத்தா", "मादरचोद", "बहनचोद", "भोसड़ी", "चूतिया", "रंडी"];

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

const WORD_RE = new RegExp(
  `(?<![a-z])(?:${WORDS.map((w) => [...w].map((c) => (c === " " ? "\\s+" : `${c}+`)).join("")).join("|")})s?(?![a-z])`,
);

const clean = (s: string) => s.normalize("NFKC").replace(/[\u200B-\u200F\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g, "");

function badWords(text: string) {
  const lower = clean(text).toLowerCase();
  const plain = lower.replace(/[013457@$!]/g, (c) => LEET[c]);
  // "n u d e s" and "n.u.d.e.s" become "nudes".
  const joined = plain.replace(/(?<![a-z])(?:[a-z][\s._*-]+){2,}[a-z](?![a-z])/g, (m) => m.replace(/[^a-z]/g, ""));
  return WORD_RE.test(lower) || WORD_RE.test(plain) || WORD_RE.test(joined) || SCRIPT_WORDS.some((w) => lower.includes(w));
}

// Endings that are also English words ("home.in the") only count when nothing follows.
const LINK_RE =
  /https?:|www\.|\b[a-z0-9-]+\s?(?:\.|\(dot\)|\sdot\s)\s?(?:com|net|org|io)\b|\b[a-z0-9-]+\.(?:gg|ly|xyz|site|tv|ru|uk|dev|shop|store|co\.[a-z]{2})\b|\b[a-z0-9-]+\.(?:in|co|me|app|online|link|info|live|chat|club|top)(?:\/|\s*$)/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE_RE = /(?:\+?\p{Nd}[\s\-().]{0,2}){8,}/u;

// "I'm 15", "im 14 yrs", "16 f". Deliberately does not match "I'm 15 minutes away".
const MINOR_RES = [
  /\b(?:i\s?am|i['’]?m|iam)\s+(?:only\s+|just\s+)?(?:[6-9]|1[0-7])\s*(?:(?:years?|yrs?)(?:\s*old)?|y\/?o|yo)?\s*(?:$|[.,!?]|and\b|[mf]\b)/i,
  /^\s*(?:1[0-7]\s*[/ ]?\s*(?:f|m|male|female|boy|girl)|(?:f|m|male|female)\s*[/ ]?\s*1[0-7])\s*$/i,
];

export const MAX_MESSAGE = 500;

export function checkMessage(raw: unknown): { text: string } | { refused: Refusal } {
  if (typeof raw !== "string") return { refused: "empty" };
  const text = clean(raw).trim().slice(0, MAX_MESSAGE);
  if (!text) return { refused: "empty" };
  if (MINOR_RES.some((r) => r.test(text))) return { refused: "minor" };
  if (EMAIL_RE.test(text) || PHONE_RE.test(text)) return { refused: "contact" };
  if (LINK_RE.test(text)) return { refused: "link" };
  if (badWords(text)) return { refused: "language" };
  return { text };
}

/** Returns a tidy nickname, or null if it can't be used. */
export function checkName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = clean(raw).replace(/\s+/g, " ").trim();
  if ([...name].length < 2 || [...name].length > 20) return null;
  if (!/^[\p{L}\p{M}\p{N} _.'-]+$/u.test(name) || !/\p{L}/u.test(name)) return null;
  if (/^(oppo|admin|moderator|support|system)$/i.test(name)) return null;
  return "text" in checkMessage(name) ? name : null;
}
