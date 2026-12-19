import assert from "node:assert/strict";
import { test } from "node:test";
import { differences, flip, validAnswers } from "../src/shared/cards.ts";
import { score } from "../src/shared/match.ts";
import { checkMessage, checkName } from "../src/shared/moderation.ts";

const why = (s: string) => { const r = checkMessage(s); return "refused" in r ? r.refused : "ok"; };

test("everyday messages go through", () => {
  for (const s of [
    "Coffee is better, fight me", "I'm 15 minutes away", "I am 25", "im 18", "I have 12 cats", "that costs 10000", "no way. in my town we drink tea",
    "ok.me too", "Sunni and Shia", "my Maine Coon is huge", "grape juice", "therapist said so", "Scunthorpe", "damn that's shit", "Niger is a country", "class at 5", "raccoon",
    "டீ தான் best", "चाय सबसे अच्छी है", "tea da machan", "cute dogs", "I love it.so much", "14 cups a day", "im 6 feet tall",
  ]) assert.equal(why(s), "ok", s);
});

test("unsafe messages are refused", () => {
  const cases: Record<string, string[]> = {
    link: ["http://a.b", "go to www.x.y", "evil.com now", "evil . com", "evil dot com", "join t.me/abc", "bit.ly/3", "visit foo.xyz now", "my site foo.in"],
    contact: ["call 98765 43210", "+91-98765-43210", "me@mail.com", "௯௮௭௬௫௪௩௨௧௦"],
    minor: ["I'm 15", "im 14 yrs old", "i am 16 and bored", "I’m only 12", "15 f", "M 16", "im 17 m"],
    language: ["send nudes", "n u d e s", "n.u.d.e.s", "s3nd nud3s", "NUUUDES", "kys", "nu\u200Bdes", "thevdiya", "தேவடியா"],
    empty: ["", "   ", "\u200B"],
  };
  for (const [want, list] of Object.entries(cases)) for (const s of list) assert.equal(why(s), want, s);
});

test("nicknames", () => {
  assert.equal(checkName("  Tea   Lover "), "Tea Lover");
  assert.equal(checkName("தமிழ்"), "தமிழ்");
  assert.equal(checkName("José"), "José");
  for (const bad of ["a", "", "x".repeat(21), "12345", "<b>hi</b>", "Oppo", "slut", "foo.com", null, 5]) assert.equal(checkName(bad), null, String(bad));
});

test("matching gets less picky over time", () => {
  const p = (gid: string, answers: string, lang = "en", since = 0) => ({ gid, answers, lang, since });
  const a = p("a", "00000");
  assert.ok(score(a, p("b", "11111"), 0) > score(a, p("c", "11100"), 0));
  assert.equal(score(a, p("b", "10000"), 4_999), -1);
  assert.ok(score(a, p("b", "10000"), 5_000) > 0);
  assert.equal(score(a, p("b", "11111", "ta"), 9_999), -1);
  assert.ok(score(a, p("b", "11111", "ta"), 10_000) > 0);
  assert.equal(score(a, p("b", "00000"), 14_999), -1);
  assert.ok(score(a, p("b", "00000"), 15_000) >= 0);
  assert.ok(score(a, p("b", "00000", "ta", 14_999), 15_000) >= 0, "someone who has waited takes the next arrival");
  assert.equal(score(a, p("a", "11111"), 60_000), -1);
});

test("cards", () => {
  assert.equal(flip("01101"), "10010");
  assert.deepEqual(differences("01101", "01001"), [2]);
  assert.ok(!validAnswers("0110") && !validAnswers("01102") && !validAnswers(["0", "1"]) && validAnswers("01101"));
});
