import type { Refusal } from "./moderation.ts";

export type Reason = "harassment" | "sexual" | "underage" | "spam" | "other";
export const REASONS: Record<Reason, string> = {
  harassment: "Harassment or hate",
  sexual: "Sexual messages",
  underage: "Seems to be under 18",
  spam: "Spam or scam",
  other: "Something else",
};

/** Browser to matchmaker. */
export type QueueIn =
  | { t: "find"; answers: string }
  | { t: "oppo"; answers: string }
  | { t: "idle" }
  | { t: "accept"; id: string }
  | { t: "decline"; id: string };

/** Matchmaker to browser. */
export type QueueOut =
  | { t: "searching"; online: number }
  | { t: "holding" }
  | { t: "offer"; id: string; name: string; ms: number }
  | { t: "offer_gone" }
  | { t: "matched"; token: string; partner: string; partnerAnswers: string; prompt: string };

export interface ChatMessage { id: string; mine: boolean; text: string; at: number }

/** Browser to chat room. */
export type RoomIn =
  | { t: "msg"; id: string; text: string }
  | { t: "typing" }
  | { t: "leave" }
  | { t: "block" }
  | { t: "report"; reason: Reason };

export type EndReason = "left" | "noshow" | "removed" | "underage" | "reported" | "blocked";

/** Chat room to browser. */
export type RoomOut =
  | { t: "ready"; history: ChatMessage[]; partnerHere: boolean }
  | { t: "msg"; message: ChatMessage }
  | { t: "refused"; id: string; why: Refusal | "slow" }
  | { t: "typing" }
  | { t: "presence"; here: boolean }
  | { t: "ended"; why: EndReason }
  | { t: "report_failed" };

export const CLOSE_REPLACED = 4001;
export const CLOSE_BANNED = 4003;

export interface Boot { name: string | null; lang: string | null; online: number; siteKey: string; contact: string; banned: boolean }
