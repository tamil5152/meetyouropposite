// The real Worker with a stand-in for Workers AI, so tests run offline.
import worker from "../src/worker/index.ts";
import type { Env } from "../src/worker/env.ts";

export { Matchmaker, ChatRoom } from "../src/worker/index.ts";

const AI: Env["AI"] = {
  async run(_model, input) {
    const { messages } = input as { messages: { content: string }[] };
    const last = messages.at(-1)!.content;
    if (last === "break please") throw new Error("model down");
    if (last === "leak please") return { response: "see https://bad.example.com" };
    return { response: `You said: ${last}` };
  },
};

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => worker.fetch(req, { ...env, AI }, ctx),
  scheduled: worker.scheduled,
};
