export interface Question { ask: string; a: string; b: string }

/**
 * Three ways people can be opposites. Everyone gets one question from each, but
 * not the same one. Side A always leans to `traits[0]` and side B to `traits[1]`,
 * so two people can be compared even when they answered different questions.
 *
 * Add questions at the end of a list. Keep the sides short: they're shown big.
 */
export const AXES: { traits: [string, string]; prompt: string; questions: Question[] }[] = [
  {
    traits: ["Calm", "Wild"],
    prompt: "A calm life or a wild one? Make your case.",
    questions: [
      { ask: "Which would you rather drink?", a: "Tea", b: "Coffee" },
      { ask: "Which pet would you choose?", a: "Cat", b: "Dog" },
      { ask: "It starts raining. What do you do?", a: "Watch it", b: "Run out in it" },
      { ask: "How do you like your food?", a: "Mild", b: "Extra spicy" },
      { ask: "You're at a theme park. Where are you?", a: "Holding the bags", b: "Front row" },
      { ask: "What's playing while you work?", a: "Silence", b: "Loud music" },
      { ask: "Pick a film for tonight.", a: "An old favourite", b: "Horror" },
      { ask: "How would you cross the country?", a: "Slow train", b: "Motorbike" },
      { ask: "You have one free week. Where to?", a: "Quiet hills", b: "Big city" },
      { ask: "Someone starts an argument. You?", a: "Let it go", b: "Join in" },
    ],
  },
  {
    traits: ["Planner", "Improviser"],
    prompt: "Plan it or wing it? Win them over.",
    questions: [
      { ask: "How do you travel?", a: "Full plan", b: "Just a ticket" },
      { ask: "When do you study for an exam?", a: "Weeks before", b: "Night before" },
      { ask: "When do you pack your bag?", a: "Days early", b: "On the way out" },
      { ask: "When do you charge your phone?", a: "Charge at 50%", b: "Charge at 2%" },
      { ask: "What do you order at a restaurant?", a: "My usual", b: "Something new" },
      { ask: "You get some extra money. What now?", a: "Save it", b: "Spend it" },
      { ask: "What time do you show up?", a: "Always early", b: "Always late" },
      { ask: "How do you cook?", a: "Follow a recipe", b: "Just guess" },
      { ask: "What does your desk look like?", a: "Tidy desk", b: "Messy desk" },
      { ask: "How many unread messages do you have?", a: "Zero unread", b: "Hundreds unread" },
    ],
  },
  {
    traits: ["Loner", "People person"],
    prompt: "Time alone or a room full of people? Defend yours.",
    questions: [
      { ask: "It's Friday night. Where are you?", a: "Staying home", b: "Going out" },
      { ask: "You have big news. How do you share it?", a: "Text", b: "Call" },
      { ask: "Who's at your birthday?", a: "Two friends", b: "Everyone" },
      { ask: "When do you leave a party?", a: "Leave first", b: "Leave last" },
      { ask: "A stranger sits next to you. You?", a: "Headphones on", b: "Say hello" },
      { ask: "There's a project to do. How?", a: "Work alone", b: "Work as a team" },
      { ask: "You're lost. What do you do?", a: "Check the map", b: "Ask someone" },
      { ask: "How do you play games?", a: "Single player", b: "Multiplayer" },
      { ask: "Someone takes out a camera. You?", a: "Step aside", b: "Pose" },
      { ask: "An unknown number is calling.", a: "Ignore the call", b: "Answer it" },
    ],
  },
];

export const AGREE_PROMPT = "You two agree on everything. Find something to fight about.";

export const LANGS: Record<string, string> = {
  en: "English", ta: "தமிழ் (Tamil)", hi: "हिन्दी (Hindi)", te: "తెలుగు (Telugu)", ml: "മലയാളം (Malayalam)",
  kn: "ಕನ್ನಡ (Kannada)", bn: "বাংলা (Bengali)", es: "Español", pt: "Português", fr: "Français", de: "Deutsch",
  it: "Italiano", ru: "Русский", tr: "Türkçe", ar: "العربية", id: "Bahasa Indonesia", ja: "日本語", ko: "한국어", zh: "中文",
};

/**
 * Answers are one "question number + side" per axis, such as "3a-0b-7a".
 */
const parse = (answers: string) => answers.split("-").map((p) => ({ q: parseInt(p, 10), side: p.endsWith("b") ? 1 : 0 }) as const);

export const validAnswers = (s: unknown): s is string =>
  typeof s === "string" && /^\d{1,2}[ab](-\d{1,2}[ab])*$/.test(s) &&
  s.split("-").length === AXES.length && parse(s).every(({ q }, i) => q < AXES[i].questions.length);

const option = (axis: number, q: number, side: 0 | 1) => { const x = AXES[axis].questions[q]; return side ? x.b : x.a; };

/** What they picked, one per axis. */
export const picks = (answers: string) => parse(answers).map(({ q, side }, i) => option(i, q, side));

/** What they turned down. */
export const passed = (answers: string) => parse(answers).map(({ q, side }, i) => option(i, q, side ? 0 : 1));

/** What that says about them, one per axis. */
export const traits = (answers: string) => parse(answers).map(({ side }, i) => AXES[i].traits[side]);

export const flip = (answers: string) => answers.replace(/[ab]/g, (c) => (c === "a" ? "b" : "a"));

/** The axes where two people landed on opposite sides. */
export const differences = (x: string, y: string) => {
  const [p, q] = [parse(x), parse(y)];
  return AXES.map((_, i) => i).filter((i) => p[i].side !== q[i].side);
};

/** One random question per axis, skipping ones already seen until they run out. */
export function deal(seen: string[]) {
  return AXES.map((axis, i) => {
    const all = axis.questions.map((_, q) => q);
    const fresh = all.filter((q) => !seen.includes(`${i}.${q}`));
    const from = fresh.length ? fresh : all;
    return from[Math.floor(Math.random() * from.length)];
  });
}
