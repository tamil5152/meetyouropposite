# Meet Your Opposite

Answer three quick questions, then chat live with someone who picked the other side. Guests only, no accounts. If nobody is around, Oppo (a clearly labelled AI) argues with you while you wait.

Everything runs on one Cloudflare Worker.

## Put it online

You need Node.js 22 or newer and a free Cloudflare account.

```bash
git clone https://github.com/tamil5152/meetyouropposite
cd meetyouropposite
npm install
npx wrangler login
npx wrangler d1 create meetyouropposite-db
```

1. If the last command offers to edit your config, say no. Copy the `database_id` it prints into `wrangler.jsonc`, replacing the zeros.
2. Deploy:

   ```bash
   npm run deploy
   ```

The tables and the key that signs guest cookies are created on the first visit. To use your own key instead, run `npx wrangler secret put SESSION_SECRET`.

Commit the changed `database_id`. It isn't a secret.

### Before you share it widely

- **Turn on the bot check.** In the Cloudflare dashboard, create a Turnstile widget for your address. Put the site key in `TURNSTILE_SITE_KEY` in `wrangler.jsonc`, run `npx wrangler secret put TURNSTILE_SECRET_KEY`, then deploy again. It stays off until both are set.
- **Set `CONTACT_EMAIL`** in `wrangler.jsonc`. It appears on the privacy page and to banned people.
- **Have the rules and privacy pages checked.** They describe what the code does, but they aren't legal advice.

## Run it on your computer

```bash
cp .dev.vars.example .dev.vars
npm run dev
```

Open the address it prints in a normal window and a private window. Two normal tabs share one guest, so the second tab replaces the first.

## Read reports and manage bans

```bash
# Latest reports
npx wrangler d1 execute DB --remote --command "SELECT datetime(created_at/1000,'unixepoch') AS at, reason, offender_name, offender_gid, transcript FROM reports ORDER BY created_at DESC LIMIT 20"

# Ban a guest for 30 days
npx wrangler d1 execute DB --remote --command "INSERT OR REPLACE INTO bans VALUES ('g_PASTE_ID','manual',(unixepoch()+2592000)*1000,unixepoch()*1000)"

# Lift a ban
npx wrangler d1 execute DB --remote --command "DELETE FROM bans WHERE key='g_PASTE_ID'"
```

A manual ban applies the next time that person connects.

## How matching works

| Longest wait of the two | Who can match |
|---|---|
| 0-5 s | Same language, at least 2 of 3 opposite |
| 5-10 s | Same language, at least 1 of 3 opposite |
| 10-15 s | Any language, at least 1 of 3 opposite |
| 15 s and over | Anyone |

The most different person wins. Someone chatting with Oppo can still be matched, but they're asked first.

## Where things are

| Path | What it does |
|---|---|
| `src/shared/cards.ts` | The questions, opening topics and languages |
| `src/shared/match.ts` | Matching rules |
| `src/shared/moderation.ts` | Word, link, contact and age filters |
| `src/worker/matchmaker.ts` | Who is online, and pairing |
| `src/worker/room.ts` | One chat: messages, reconnecting, reports |
| `src/worker/oppo.ts` | Oppo's character and daily limits |
| `src/client/` | The website |

### Questions

There are 30 questions in three groups: calm or wild, planner or improviser, loner or people person. Everyone gets one random question from each group, and new ones for every new person. Because each side of a question leans the same way as the rest of its group, two people can be compared even when they answered different questions.

To add a question, put it at the end of its group in `cards.ts`, with the calm, planner or loner choice as `a`.

## Tests

```bash
npm test
```

This starts the real Worker locally and takes about a minute. Oppo's AI model is replaced by a stand-in.
