import schema from "../../migrations/0001_init.sql";
import { matchmaker, type Env } from "./env.ts";

// Only finished results are remembered: one request can't wait on another's work.
let secret = "";
let tablesReady = false;

/** Every statement is "IF NOT EXISTS", so this is safe on a database that is already set up. */
export async function ensureTables(env: Env) {
  if (tablesReady) return;
  const statements = schema.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
  await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
  tablesReady = true;
}

/**
 * Lets the site work straight after its first deploy. The key that signs guest
 * cookies is SESSION_SECRET if you set one. Otherwise the matchmaker makes a
 * random key once and keeps it.
 */
export async function prepare(env: Env): Promise<Env> {
  await ensureTables(env);
  secret ||= env.SESSION_SECRET || (await matchmaker(env).secret());
  return { ...env, SESSION_SECRET: secret };
}
