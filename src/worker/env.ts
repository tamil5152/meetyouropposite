import type { Matchmaker } from "./matchmaker.ts";
import type { ChatRoom } from "./room.ts";

export interface Env {
  MATCHMAKER: DurableObjectNamespace<Matchmaker>;
  ROOM: DurableObjectNamespace<ChatRoom>;
  DB: D1Database;
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  RL_NET: RateLimit;
  RL_OPPO: RateLimit;
  /** Optional in Cloudflare. `prepare` fills it in for the Worker. */
  SESSION_SECRET: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_EMAIL: string;
  OPPO_MODEL: string;
  OPPO_PER_GUEST: string;
  OPPO_PER_DAY: string;
}

export const matchmaker = (env: Env) => env.MATCHMAKER.getByName("global");

export const DAY = 86_400_000;

export async function ban(env: Env, keys: (string | undefined)[], reason: string, ms = DAY) {
  const now = Date.now();
  const q = env.DB.prepare(
    "INSERT INTO bans (key, reason, until, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (key) DO UPDATE SET reason = ?2, until = max(until, ?3)",
  );
  await env.DB.batch(keys.filter((k) => k !== undefined).map((k) => q.bind(k, reason, now + ms, now)));
}

export async function isBanned(env: Env, ...keys: string[]) {
  const row = await env.DB.prepare("SELECT 1 FROM bans WHERE key IN (?1, ?2) AND until > ?3 LIMIT 1")
    .bind(keys[0], keys[1] ?? keys[0], Date.now())
    .first();
  return row !== null;
}
