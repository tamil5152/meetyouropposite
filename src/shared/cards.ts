export interface Card {
  /** The question shown above the two choices. */
  ask: string;
  a: string;
  b: string;
  /** A picture for each side, so the choice is clear in any language. */
  icons: [string, string];
  /** Plain words for each side, when the name alone might confuse someone. */
  hints?: [string, string];
  /** Opening topic when two people differ on this card. */
  prompt: string;
}

/** Everyone answers the same cards, so any two people can be compared. */
export const CARDS: Card[] = [
  { ask: "Which would you rather drink?", a: "Tea", b: "Coffee", icons: ["🍵", "☕"], prompt: "Tea or coffee? Talk them out of theirs." },
  { ask: "When do you feel most awake?", a: "Early bird", b: "Night owl", icons: ["🌅", "🌙"], hints: ["In the morning", "Late at night"], prompt: "What is the best hour of the day? Make your case." },
  { ask: "Where would you go on holiday?", a: "Beach", b: "Mountains", icons: ["🏖️", "⛰️"], prompt: "You have one free week. Sell them your trip." },
  { ask: "Which pet would you choose?", a: "Cats", b: "Dogs", icons: ["🐱", "🐶"], prompt: "Cats or dogs? Open with your strongest argument." },
  { ask: "How do you like to talk to friends?", a: "Call", b: "Text", icons: ["📞", "💬"], prompt: "Something big happened. Why call, or why text?" },
];

export const AGREE_PROMPT = "You two agree on everything. Find something to fight about.";

export const LANGS: Record<string, string> = {
  en: "English", ta: "தமிழ் (Tamil)", hi: "हिन्दी (Hindi)", te: "తెలుగు (Telugu)", ml: "മലയാളം (Malayalam)",
  kn: "ಕನ್ನಡ (Kannada)", bn: "বাংলা (Bengali)", es: "Español", pt: "Português", fr: "Français", de: "Deutsch",
  it: "Italiano", ru: "Русский", tr: "Türkçe", ar: "العربية", id: "Bahasa Indonesia", ja: "日本語", ko: "한국어", zh: "中文",
};

/** Answers are a string such as "01101": 0 is side A, 1 is side B. */
export const validAnswers = (s: unknown): s is string =>
  typeof s === "string" && s.length === CARDS.length && /^[01]+$/.test(s);

export const pick = (answers: string, i: number) => (answers[i] === "0" ? CARDS[i].a : CARDS[i].b);

export const flip = (answers: string) => [...answers].map((c) => (c === "0" ? "1" : "0")).join("");

export const differences = (x: string, y: string) =>
  CARDS.map((_, i) => i).filter((i) => x[i] !== y[i]);
