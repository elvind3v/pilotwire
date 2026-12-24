import http from "node:http";
import type { AddressInfo } from "node:net";

// A tiny fake of the Telegram Bot API for tests. It speaks just enough of the
// protocol: getMe, deleteWebhook, getUpdates (long polling with offsets),
// sendMessage, answerCallbackQuery, editMessageText.

export interface Call {
  token: string;
  method: string;
  params: Record<string, any>;
}

interface BotState {
  id: number;
  updates: Array<{ update_id: number } & Record<string, unknown>>;
  wake: Array<() => void>;
}

export class MockTelegram {
  calls: Call[] = [];
  #bots = new Map<string, BotState>();
  #failures = new Map<string, Array<Record<string, unknown>>>();
  #server: http.Server;
  baseUrl = "";

  constructor() {
    this.#server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => void this.#handle(req, res, body));
    });
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    this.baseUrl = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  addBot(token: string, id = 1000 + this.#bots.size): void {
    this.#bots.set(token, { id, updates: [], wake: [] });
  }

  push(token: string, update: { update_id: number } & Record<string, unknown>): void {
    const bot = this.#bots.get(token)!;
    bot.updates.push(update);
    for (const w of bot.wake.splice(0)) w();
  }

  // The next call of this method for this bot answers with this error body.
  failNext(token: string, method: string, body: Record<string, unknown>): void {
    const key = `${token}:${method}`;
    this.#failures.set(key, [...(this.#failures.get(key) ?? []), body]);
  }

  callsOf(token: string, method: string): Call[] {
    return this.calls.filter((c) => c.token === token && c.method === method);
  }

  async #handle(req: http.IncomingMessage, res: http.ServerResponse, body: string): Promise<void> {
    const parts = (req.url ?? "").split("/"); // ["", "bot<token>", "method"]
    const token = (parts[1] ?? "").replace(/^bot/, "");
    const method = parts[2] ?? "";
    const params = body ? (JSON.parse(body) as Record<string, any>) : {};
    this.calls.push({ token, method, params });
    const bot = this.#bots.get(token);
    const reply = (obj: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(obj));
    };
    if (!bot) return reply({ ok: false, error_code: 401, description: "Unauthorized" });

    const queued = this.#failures.get(`${token}:${method}`);
    if (queued?.length) return reply(queued.shift());

    switch (method) {
      case "getMe":
        return reply({ ok: true, result: { id: bot.id, is_bot: true, username: `bot${bot.id}` } });
      case "getUpdates": {
        if (params.offset !== undefined) {
          bot.updates = bot.updates.filter((u) => u.update_id >= params.offset);
        }
        if (bot.updates.length === 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 40);
            bot.wake.push(() => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
        return reply({ ok: true, result: [...bot.updates] });
      }
      case "sendMessage":
        return reply({ ok: true, result: { message_id: 1 } });
      default:
        return reply({ ok: true, result: true });
    }
  }
}
