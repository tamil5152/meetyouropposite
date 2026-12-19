/** A WebSocket that reconnects by itself until it is closed or told to stop. */
export class LiveSocket {
  private ws?: WebSocket;
  private timer?: number;
  private ping?: number;
  private tries = 0;
  private done = false;
  private path: string;
  private protocols: string[];
  private on: { open(): void; message(data: unknown): void; /** Return false to stop retrying. */ drop(code: number, tries: number): boolean };

  constructor(path: string, protocols: string[], on: LiveSocket["on"]) {
    this.path = path;
    this.protocols = protocols;
    this.on = on;
    this.connect();
    window.addEventListener("online", this.now);
    document.addEventListener("visibilitychange", this.now);
  }

  private now = () => {
    if (!this.done && !document.hidden && this.timer !== undefined) {
      clearTimeout(this.timer);
      this.connect();
    }
  };

  private connect() {
    this.timer = undefined;
    const url = new URL(this.path, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = (this.ws = new WebSocket(url, this.protocols));
    ws.onopen = () => {
      this.tries = 0;
      this.ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 25_000);
      this.on.open();
    };
    ws.onmessage = (e) => {
      if (e.data !== "pong" && !this.done) this.on.message(JSON.parse(e.data));
    };
    ws.onclose = (e) => {
      clearInterval(this.ping);
      if (this.done) return;
      if (!this.on.drop(e.code, ++this.tries)) return this.close();
      this.timer = window.setTimeout(() => this.connect(), Math.min(500 * 2 ** (this.tries - 1), 8_000) * (0.8 + Math.random() * 0.4));
    };
  }

  send(m: object) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  close() {
    this.done = true;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    window.removeEventListener("online", this.now);
    document.removeEventListener("visibilitychange", this.now);
    this.ws?.close(1000);
  }
}
