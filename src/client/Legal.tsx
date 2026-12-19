import { useEffect, useState } from "react";
import type { Boot } from "../shared/protocol.ts";

export function Legal({ page }: { page: "/privacy" | "/rules" }) {
  const [contact, setContact] = useState("");
  useEffect(() => {
    fetch("/api/boot").then((r) => r.json()).then((b: Boot) => setContact(b.contact ?? ""), () => {});
  }, []);
  return (
    <main className="legal">
      <a href="/">Back to Meet Your Opposite</a>
      {page === "/rules" ? (
        <>
          <h1>Rules</h1>
          <p>You must be 18 or older.</p>
          <p>Argue about opinions, not about who someone is. Hate, threats, harassment and sexual messages get you removed.</p>
          <p>Don't share or ask for phone numbers, email addresses, social accounts or where someone lives. Links are blocked.</p>
          <p>Leave a chat at any time. Report anyone who breaks these rules. Someone reported from three different devices in a day is banned for 24 hours.</p>
          <p>The people here are strangers. If someone threatens you or you feel unsafe, leave the chat and contact your local police or emergency services.</p>
        </>
      ) : (
        <>
          <h1>Privacy</h1>
          <h2>What we keep</h2>
          <p>Your nickname, your language and a random guest number are kept in a cookie in your browser for 30 days. The cookie is needed for the site to work. There is no advertising or tracking.</p>
          <p>Your card answers are kept while you're online. The person you're matched with can see them, along with your nickname.</p>
          <p>Messages are stored while you chat and for 10 minutes after the chat ends, then deleted.</p>
          <h2>If a chat is reported</h2>
          <p>We keep a copy of that chat, both guest numbers and a scrambled code made from each person's network address and browser. Reports are deleted after 90 days. We don't store your network address itself in our database.</p>
          <p>If you block someone, we remember not to match the two of you for 30 days.</p>
          <h2>Oppo</h2>
          <p>Oppo is an AI, not a person. What you write to Oppo is processed by Cloudflare Workers AI to create a reply. We don't store it.</p>
          <h2>Who runs the servers</h2>
          <p>The site runs on Cloudflare, which processes network addresses and technical logs to deliver and protect it.</p>
          {contact && (
            <>
              <h2>Contact</h2>
              <p>For questions, complaints or to have your data removed, write to <a href={`mailto:${contact}`}>{contact}</a>.</p>
            </>
          )}
        </>
      )}
    </main>
  );
}
