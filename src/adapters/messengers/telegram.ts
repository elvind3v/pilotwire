import type { InboundEvent, MessengerAdapter } from "../../core/messenger.ts";
import type { Operation } from "../../core/types.ts";

// Telegram messenger adapter (decisions 3, 10, 14, 23, 43, 44).
// One bot per project, each with its own long-polling loop. No dependencies,
// outbound connections only. Bot tokens are held in memory and never put into
// error messages or logs.

export interface TelegramBot {
  projectId: string;
  token: string;
  ownerUserId: string; // the one allowlisted user; also the private chat id
}

export interface Labels {
  approvalTitle: string;
  approve: string;
  reject: string;
  offerTitle: string;
  execute: string;
  skip: string;
  answered: string;
}

export const EN_LABELS: Labels = {
  approvalTitle: "Approval needed",
  approve: "Approve",
  reject: "Reject",
  offerTitle: "Message received while Pilotwire was offline",
  execute: "Execute",
  skip: "Skip",
  answered: "Answer sent",
};

export interface TelegramOptions {
  bots: TelegramBot[];
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  pollSeconds?: number; // long-poll length, default 30
  minGapMs?: number; // minimum gap between sends per bot (Telegram: ~1 message/second), default 1100
  retryDelayMs?: number; // wait after a polling error, default 3000
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onError?: (projectId: string, message: string) => void;
  onReject?: (projectId: string, reason: string) => void; // at most once a minute per bot
  labels?: Labels;
}

class TelegramError extends Error {
  code: number | undefined;
  retryAfter: number | undefined;
  constructor(message: string, code?: number, retryAfter?: number) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

interface TgUser { id: number; is_bot?: boolean }
interface TgMessage {
  message_id: number;
  date: number;
  text?: string;
  from?: TgUser;
  chat?: { id: number; type: string };
  forward_origin?: unknown;
  forward_date?: unknown;
  forward_from?: unknown;
  via_bot?: unknown;
}
interface TgCallback { id: string; from?: TgUser; data?: string; message?: TgMessage }
interface TgUpdate { update_id: number; message?: TgMessage; callback_query?: TgCallback }

const APPROVAL_DATA = /^pw:a:([A-Za-z0-9_.-]+):([yn])$/;
const QUEUE_DATA = /^pw:q:([A-Za-z0-9_.-]+):([xs])$/;
const REJECT_REPORT_GAP_MS = 60_000;

export class TelegramMessenger implements MessengerAdapter {
  readonly id = "telegram";
  #bots = new Map<string, TelegramBot>();
  #base: string;
  #fetch: typeof fetch;
  #pollSeconds: number;
  #minGapMs: number;
  #retryDelayMs: number;
  #sleep: ((ms: number) => Promise<void>) | undefined;
  #now: () => number;
  #onError: (projectId: string, message: string) => void;
  #onReject: (projectId: string, reason: string) => void;
  #labels: Labels;
  #handler: ((event: InboundEvent) => void) | undefined;
  #abort: AbortController | undefined;
  #loops: Promise<void>[] = [];
  #lastSend = new Map<string, number>();
  #sendChain = new Map<string, Promise<unknown>>();
  #lastRejectReport = new Map<string, number>();

  constructor(options: TelegramOptions) {
    for (const bot of options.bots) this.#bots.set(bot.projectId, bot);
    this.#base = options.baseUrl ?? "https://api.telegram.org";
    this.#fetch = options.fetchImpl ?? fetch;
    this.#pollSeconds = options.pollSeconds ?? 30;
    this.#minGapMs = options.minGapMs ?? 1100;
    this.#retryDelayMs = options.retryDelayMs ?? 3000;
    this.#sleep = options.sleep;
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError ?? (() => {});
    this.#onReject = options.onReject ?? (() => {});
    this.#labels = options.labels ?? EN_LABELS;
  }

  onInbound(handler: (event: InboundEvent) => void): void {
    this.#handler = handler;
  }

  // Fails (and starts nothing) if any bot token does not work (fail-closed).
  async start(): Promise<void> {
    for (const bot of this.#bots.values()) {
      const me = await this.#call<{ is_bot?: boolean }>(bot, "getMe", {});
      if (me.is_bot !== true) throw new Error(`Token for project ${bot.projectId} is not a bot token`);
      // Long polling and webhooks exclude each other.
      await this.#call(bot, "deleteWebhook", { drop_pending_updates: false });
    }
    this.#abort = new AbortController();
    const signal = this.#abort.signal;
    this.#loops = [...this.#bots.values()].map((bot) => this.#poll(bot, signal));
  }

  async stop(): Promise<void> {
    this.#abort?.abort();
    await Promise.allSettled(this.#loops);
    this.#loops = [];
  }

  // ---------- sending ----------

  async sendText(projectId: string, text: string, options?: { silent?: boolean }): Promise<void> {
    const bot = this.#botFor(projectId);
    return this.#send(bot, "sendMessage", {
      chat_id: bot.ownerUserId,
      text,
      disable_notification: options?.silent === true,
      link_preview_options: { is_disabled: true },
      // No parse_mode: plain text only (decision 44).
    });
  }

  async sendApproval(projectId: string, approvalId: string, operation: Operation): Promise<void> {
    const bot = this.#botFor(projectId);
    const l = this.#labels;
    return this.#send(bot, "sendMessage", {
      chat_id: bot.ownerUserId,
      text: `${l.approvalTitle}:\n${operation.kind}: ${operation.target}`,
      disable_notification: false, // approvals always make a sound
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [[
          { text: l.approve, callback_data: callbackData("a", approvalId, "y") },
          { text: l.reject, callback_data: callbackData("a", approvalId, "n") },
        ]],
      },
    });
  }

  async sendQueueOffer(projectId: string, itemId: string, preview: string): Promise<void> {
    const bot = this.#botFor(projectId);
    const l = this.#labels;
    return this.#send(bot, "sendMessage", {
      chat_id: bot.ownerUserId,
      text: `${l.offerTitle}:\n${preview}`,
      disable_notification: false,
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [[
          { text: l.execute, callback_data: callbackData("q", itemId, "x") },
          { text: l.skip, callback_data: callbackData("q", itemId, "s") },
        ]],
      },
    });
  }

  // ---------- polling and filtering ----------

  async #poll(bot: TelegramBot, signal: AbortSignal): Promise<void> {
    let offset: number | undefined;
    while (!signal.aborted) {
      let updates: TgUpdate[];
      try {
        updates = await this.#call<TgUpdate[]>(
          bot,
          "getUpdates",
          // "message" and "callback_query" only: edited messages are never delivered (decision 43).
          { offset, timeout: this.#pollSeconds, allowed_updates: ["message", "callback_query"] },
          signal,
        );
      } catch (e) {
        if (signal.aborted) return;
        const err = e as TelegramError;
        this.#onError(bot.projectId, err.message);
        if (err.code === 401 || err.code === 409) return; // revoked token or a second poller: stop this bot
        await this.#wait(this.#retryDelayMs, signal);
        continue;
      }
      for (const update of updates) {
        offset = update.update_id + 1; // confirms the update on the next call
        try {
          await this.#dispatch(bot, update);
        } catch (e) {
          this.#onError(bot.projectId, (e as Error).message);
        }
      }
    }
  }

  async #dispatch(bot: TelegramBot, update: TgUpdate): Promise<void> {
    if (update.message) return this.#onMessage(bot, update.update_id, update.message);
    if (update.callback_query) return this.#onCallback(bot, update.callback_query);
    // every other update type is ignored
  }

  #onMessage(bot: TelegramBot, updateId: number, m: TgMessage): void {
    if (m.chat?.type !== "private" || m.from?.is_bot === true || m.from === undefined) return;
    if (String(m.from.id) !== bot.ownerUserId || m.chat.id !== m.from.id) {
      this.#reportReject(bot, "message from a user who is not the owner");
      return;
    }
    if (m.forward_origin || m.forward_date || m.forward_from || m.via_bot) return; // never a task (decision 43)
    if (typeof m.text !== "string" || m.text === "") return; // text only (decision 23)
    this.#handler?.({
      type: "text",
      projectId: bot.projectId,
      userId: String(m.from.id),
      text: m.text,
      dedupeKey: `telegram:${bot.projectId}:${updateId}`,
      sentAt: m.date * 1000,
    });
  }

  async #onCallback(bot: TelegramBot, q: TgCallback): Promise<void> {
    const fromOwner = q.from !== undefined && String(q.from.id) === bot.ownerUserId;
    const inPrivate = q.message?.chat?.type === "private" && q.message.chat.id === q.from?.id;
    if (!fromOwner || !inPrivate) {
      this.#reportReject(bot, "button tap from a user who is not the owner");
      await this.#call(bot, "answerCallbackQuery", { callback_query_id: q.id }).catch(() => undefined);
      return;
    }
    const data = q.data ?? "";
    let event: InboundEvent | undefined;
    let label = "";
    const a = APPROVAL_DATA.exec(data);
    const qu = QUEUE_DATA.exec(data);
    if (a) {
      const decision = a[2] === "y" ? "approve" : "reject";
      event = { type: "approval-answer", projectId: bot.projectId, userId: ownerOf(q), approvalId: a[1], decision };
      label = decision === "approve" ? this.#labels.approve : this.#labels.reject;
    } else if (qu) {
      const decision = qu[2] === "x" ? "execute" : "skip";
      event = { type: "queue-answer", projectId: bot.projectId, userId: ownerOf(q), itemId: qu[1], decision };
      label = decision === "execute" ? this.#labels.execute : this.#labels.skip;
    }
    // Always stop the spinner on the button.
    await this.#call(bot, "answerCallbackQuery", { callback_query_id: q.id }).catch(() => undefined);
    if (!event) return; // unknown data: ignored
    this.#handler?.(event);
    // Remove the buttons so a second tap is impossible, and show what was sent.
    await this.#call(bot, "editMessageText", {
      chat_id: bot.ownerUserId,
      message_id: q.message!.message_id,
      text: `${q.message!.text ?? ""}\n\n→ ${this.#labels.answered}: ${label}`,
      link_preview_options: { is_disabled: true },
    }).catch(() => undefined);
  }

  #reportReject(bot: TelegramBot, reason: string): void {
    const last = this.#lastRejectReport.get(bot.projectId) ?? -Infinity;
    if (this.#now() - last < REJECT_REPORT_GAP_MS) return;
    this.#lastRejectReport.set(bot.projectId, this.#now());
    this.#onReject(bot.projectId, reason);
  }

  // ---------- low level ----------

  #botFor(projectId: string): TelegramBot {
    const bot = this.#bots.get(projectId);
    if (!bot) throw new Error(`No Telegram bot for project ${projectId}`);
    return bot;
  }

  // Sends go one after another per bot, spaced out, with one retry on "too many requests".
  #send(bot: TelegramBot, method: string, params: Record<string, unknown>): Promise<void> {
    const previous = this.#sendChain.get(bot.projectId) ?? Promise.resolve();
    const job = previous.catch(() => undefined).then(async () => {
      const last = this.#lastSend.get(bot.projectId);
      if (last !== undefined) {
        const wait = this.#minGapMs - (this.#now() - last);
        if (wait > 0) await this.#wait(wait);
      }
      try {
        await this.#call(bot, method, params);
      } catch (e) {
        const err = e as TelegramError;
        if (err.code !== 429) throw err;
        await this.#wait((err.retryAfter ?? 1) * 1000);
        await this.#call(bot, method, params);
      } finally {
        this.#lastSend.set(bot.projectId, this.#now());
      }
    });
    this.#sendChain.set(bot.projectId, job);
    return job;
  }

  async #call<T>(bot: TelegramBot, method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await this.#fetch(`${this.#base}/bot${bot.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      // The raw network error can contain the URL, and the URL contains the token.
      throw new TelegramError(`Network error calling ${method}`);
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
    } | null;
    if (!data?.ok) {
      const description = (data?.description ?? "").split(bot.token).join("[token]");
      throw new TelegramError(
        `${method} failed: ${data?.error_code ?? res.status} ${description}`.trim(),
        data?.error_code ?? res.status,
        data?.parameters?.retry_after,
      );
    }
    return data.result as T;
  }

  // Sleep that ends early when the adapter is stopped.
  #wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (this.#sleep) return this.#sleep(ms);
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

function ownerOf(q: TgCallback): string {
  return String(q.from!.id);
}

// callback_data is limited to 64 bytes and may only hold safe characters.
function callbackData(kind: "a" | "q", id: string, answer: string): string {
  const data = `pw:${kind}:${id}:${answer}`;
  if (!/^[A-Za-z0-9_.-]+$/.test(id) || Buffer.byteLength(data) > 64) {
    throw new Error(`Id cannot be used in a Telegram button: ${id}`);
  }
  return data;
}
