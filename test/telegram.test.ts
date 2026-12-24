import { test } from "node:test";
import assert from "node:assert/strict";
import { TelegramMessenger } from "../src/adapters/messengers/telegram.ts";
import type { TelegramOptions } from "../src/adapters/messengers/telegram.ts";
import type { InboundEvent } from "../src/core/messenger.ts";
import { MockTelegram } from "./helpers/mock-telegram.ts";

const TOKEN_A = "1111111111:AAFakeTokenForProjectAAAAAAAAAAAAAAAAA";
const TOKEN_B = "2222222222:AAFakeTokenForProjectBBBBBBBBBBBBBBBBB";
const OWNER_A = 42;
const OWNER_B = 77;
const DATE = 1_800_000_000;

async function setup(options: Partial<TelegramOptions> = {}) {
  const mock = new MockTelegram();
  await mock.listen();
  mock.addBot(TOKEN_A);
  mock.addBot(TOKEN_B);
  const events: InboundEvent[] = [];
  const errors: string[] = [];
  const rejects: string[] = [];
  const messenger = new TelegramMessenger({
    bots: [
      { projectId: "pa", token: TOKEN_A, ownerUserId: String(OWNER_A) },
      { projectId: "pb", token: TOKEN_B, ownerUserId: String(OWNER_B) },
    ],
    baseUrl: mock.baseUrl,
    pollSeconds: 1,
    minGapMs: 0,
    retryDelayMs: 10,
    onError: (p, m) => errors.push(`${p}: ${m}`),
    onReject: (p, r) => rejects.push(`${p}: ${r}`),
    ...options,
  });
  messenger.onInbound((e) => events.push(e));
  await messenger.start();
  return {
    mock,
    messenger,
    events,
    errors,
    rejects,
    close: async () => {
      await messenger.stop();
      await mock.close();
    },
  };
}

const privateText = (id: number, text: string, uid = OWNER_A, extra: Record<string, unknown> = {}) => ({
  update_id: id,
  message: { message_id: id, date: DATE, text, from: { id: uid }, chat: { id: uid, type: "private" }, ...extra },
});

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for the condition");
    await new Promise((r) => setTimeout(r, 5));
  }
}
const quiet = (ms = 150) => new Promise((r) => setTimeout(r, ms));

test("start checks every bot and removes webhooks; only message and callback_query are requested", async () => {
  const s = await setup();
  await until(() => s.mock.callsOf(TOKEN_A, "getUpdates").length > 0);
  assert.equal(s.mock.callsOf(TOKEN_A, "getMe").length, 1);
  assert.equal(s.mock.callsOf(TOKEN_B, "deleteWebhook").length, 1);
  assert.deepEqual(s.mock.callsOf(TOKEN_A, "getUpdates")[0].params.allowed_updates, ["message", "callback_query"]);
  await s.close();
});

test("start fails (and polls nothing) if a token does not work", async () => {
  const mock = new MockTelegram();
  await mock.listen();
  const m = new TelegramMessenger({
    bots: [{ projectId: "px", token: "9999999999:NotARegisteredToken", ownerUserId: "1" }],
    baseUrl: mock.baseUrl,
  });
  await assert.rejects(m.start(), /getMe failed: 401/);
  assert.equal(mock.calls.filter((c) => c.method === "getUpdates").length, 0);
  await mock.close();
});

test("a message from the owner becomes a text event", async () => {
  const s = await setup();
  s.mock.push(TOKEN_A, privateText(5, "build the app"));
  await until(() => s.events.length === 1);
  assert.deepEqual(s.events[0], {
    type: "text",
    projectId: "pa",
    userId: "42",
    text: "build the app",
    dedupeKey: "telegram:pa:5",
    sentAt: DATE * 1000,
  });
  await s.close();
});

test("everything that must never be a task is dropped", async () => {
  const s = await setup();
  const t = TOKEN_A;
  s.mock.push(t, privateText(1, "from a stranger", 999));
  s.mock.push(t, { update_id: 2, message: { message_id: 2, date: DATE, text: "group", from: { id: OWNER_A }, chat: { id: -100, type: "supergroup" } } });
  s.mock.push(t, privateText(3, "forwarded", OWNER_A, { forward_origin: { type: "user" } }));
  s.mock.push(t, privateText(4, "via bot", OWNER_A, { via_bot: { id: 5 } }));
  s.mock.push(t, { update_id: 5, message: { message_id: 5, date: DATE, from: { id: OWNER_A }, chat: { id: OWNER_A, type: "private" }, photo: [{}] } });
  s.mock.push(t, { update_id: 6, edited_message: { message_id: 1, date: DATE, text: "edited", from: { id: OWNER_A }, chat: { id: OWNER_A, type: "private" } } });
  s.mock.push(t, privateText(7, "ok"));
  await until(() => s.events.length === 1);
  assert.equal((s.events[0] as { text: string }).text, "ok");
  assert.equal(s.events.length, 1);
  await s.close();
});

test("owners of other projects cannot use this project's bot", async () => {
  const s = await setup();
  s.mock.push(TOKEN_A, privateText(1, "I own project B", OWNER_B));
  s.mock.push(TOKEN_B, privateText(1, "mine", OWNER_B));
  await until(() => s.events.length === 1);
  assert.equal(s.events[0].projectId, "pb");
  assert.equal(s.rejects.length, 1); // reported once
  await s.close();
});

test("strangers are reported at most once a minute", async () => {
  let now = 1_000_000;
  const s = await setup({ now: () => now });
  s.mock.push(TOKEN_A, privateText(1, "x", 901));
  s.mock.push(TOKEN_A, privateText(2, "y", 902));
  await until(() => s.mock.callsOf(TOKEN_A, "getUpdates").some((c) => c.params.offset === 3));
  assert.equal(s.rejects.length, 1);
  now += 61_000;
  s.mock.push(TOKEN_A, privateText(3, "z", 903));
  await until(() => s.rejects.length === 2);
  await s.close();
});

test("updates are confirmed with the next offset", async () => {
  const s = await setup();
  s.mock.push(TOKEN_A, privateText(10, "one"));
  s.mock.push(TOKEN_A, privateText(11, "two"));
  await until(() => s.events.length === 2);
  await until(() => s.mock.callsOf(TOKEN_A, "getUpdates").some((c) => c.params.offset === 12));
  await s.close();
});

test("approval buttons: answers become events, the buttons are removed", async () => {
  const s = await setup();
  const cq = (id: number, data: string, uid = OWNER_A, chatType = "private") => ({
    update_id: id,
    callback_query: {
      id: `cb${id}`,
      from: { id: uid },
      data,
      message: { message_id: 9, date: DATE, text: "Approval needed:\ndelete: build/tmp", chat: { id: uid, type: chatType } },
    },
  });
  s.mock.push(TOKEN_A, cq(1, "pw:a:ap-1-1:y"));
  s.mock.push(TOKEN_A, cq(2, "pw:a:ap-1-2:n"));
  s.mock.push(TOKEN_A, cq(3, "pw:a:ap-1-3:y", 999)); // stranger
  s.mock.push(TOKEN_A, cq(4, "garbage"));
  await until(() => s.events.length === 2);
  await until(() => s.mock.callsOf(TOKEN_A, "answerCallbackQuery").length === 4);
  assert.deepEqual(s.events[0], { type: "approval-answer", projectId: "pa", userId: "42", approvalId: "ap-1-1", decision: "approve" });
  assert.deepEqual(s.events[1], { type: "approval-answer", projectId: "pa", userId: "42", approvalId: "ap-1-2", decision: "reject" });
  await until(() => s.mock.callsOf(TOKEN_A, "editMessageText").length === 2);
  const edit = s.mock.callsOf(TOKEN_A, "editMessageText")[0].params;
  assert.ok(String(edit.text).includes("Answer sent: Approve"));
  assert.equal(edit.reply_markup, undefined); // keyboard removed
  await s.close();
});

test("queue buttons: Execute and Skip", async () => {
  const s = await setup();
  const cq = (id: number, data: string) => ({
    update_id: id,
    callback_query: { id: `cb${id}`, from: { id: OWNER_A }, data, message: { message_id: 3, date: DATE, text: "offer", chat: { id: OWNER_A, type: "private" } } },
  });
  s.mock.push(TOKEN_A, cq(1, "pw:q:q3:x"));
  s.mock.push(TOKEN_A, cq(2, "pw:q:q4:s"));
  await until(() => s.events.length === 2);
  assert.deepEqual(s.events.map((e) => (e as { decision: string }).decision), ["execute", "skip"]);
  assert.deepEqual(s.events.map((e) => (e as { itemId: string }).itemId), ["q3", "q4"]);
  await s.close();
});

test("sendText: plain text, no previews, silent only when asked", async () => {
  const s = await setup();
  await s.messenger.sendText("pa", "hello");
  await s.messenger.sendText("pa", "quiet", { silent: true });
  const sent = s.mock.callsOf(TOKEN_A, "sendMessage");
  assert.equal(sent[0].params.chat_id, "42");
  assert.equal(sent[0].params.text, "hello");
  assert.equal(sent[0].params.disable_notification, false);
  assert.equal(sent[1].params.disable_notification, true);
  assert.deepEqual(sent[0].params.link_preview_options, { is_disabled: true });
  assert.equal("parse_mode" in sent[0].params, false);
  await s.close();
});

test("sendApproval: buttons, always audible; bad ids are refused", async () => {
  const s = await setup();
  await s.messenger.sendApproval("pa", "ap-1-1", { kind: "delete", target: "build/tmp" });
  const p = s.mock.callsOf(TOKEN_A, "sendMessage")[0].params;
  assert.equal(p.disable_notification, false);
  assert.ok(String(p.text).includes("delete: build/tmp"));
  assert.deepEqual(
    p.reply_markup.inline_keyboard[0].map((b: { callback_data: string }) => b.callback_data),
    ["pw:a:ap-1-1:y", "pw:a:ap-1-1:n"],
  );
  await assert.rejects(s.messenger.sendApproval("pa", "bad id:with colon", { kind: "other", target: "x" }));
  await assert.rejects(s.messenger.sendApproval("pa", "x".repeat(80), { kind: "other", target: "x" }));
  await s.close();
});

test("sendQueueOffer: Execute and Skip buttons", async () => {
  const s = await setup();
  await s.messenger.sendQueueOffer("pb", "q7", "old task");
  const p = s.mock.callsOf(TOKEN_B, "sendMessage")[0].params;
  assert.equal(p.chat_id, "77");
  assert.deepEqual(
    p.reply_markup.inline_keyboard[0].map((b: { callback_data: string }) => b.callback_data),
    ["pw:q:q7:x", "pw:q:q7:s"],
  );
  await s.close();
});

test("errors never contain the bot token", async () => {
  const s = await setup();
  s.mock.failNext(TOKEN_A, "sendMessage", { ok: false, error_code: 400, description: `Bad Request: chat not found ${TOKEN_A}` });
  await assert.rejects(s.messenger.sendText("pa", "x"), (e: Error) => {
    assert.ok(e.message.includes("400"));
    assert.equal(e.message.includes(TOKEN_A), false);
    return true;
  });
  await s.close();
  // a network failure: the raw error would contain the URL with the token
  const m = new TelegramMessenger({ bots: [{ projectId: "pa", token: TOKEN_A, ownerUserId: "42" }], baseUrl: "http://127.0.0.1:1", minGapMs: 0 });
  await assert.rejects(m.sendText("pa", "x"), (e: Error) => {
    assert.equal(e.message.includes(TOKEN_A), false);
    return true;
  });
});

test("'too many requests' is retried once after the wait", async () => {
  const sleeps: number[] = [];
  const s = await setup({ sleep: async (ms) => void sleeps.push(ms) });
  s.mock.failNext(TOKEN_A, "sendMessage", { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 2 } });
  await s.messenger.sendText("pa", "x");
  assert.equal(s.mock.callsOf(TOKEN_A, "sendMessage").length, 2);
  assert.ok(sleeps.includes(2000));
  await s.close();
});

test("sends are spaced out per bot", async () => {
  const sleeps: number[] = [];
  const s = await setup({ minGapMs: 1100, now: () => 5000, sleep: async (ms) => void sleeps.push(ms) });
  await s.messenger.sendText("pa", "one");
  await s.messenger.sendText("pa", "two");
  assert.deepEqual(sleeps.filter((x) => x === 1100), [1100]); // first send: no wait, second: waits
  await s.close();
});

test("a second poller (409) stops that bot and reports it", async () => {
  const s = await setup();
  s.mock.failNext(TOKEN_A, "getUpdates", { ok: false, error_code: 409, description: "Conflict: terminated by other getUpdates request" });
  await until(() => s.errors.some((e) => e.includes("409")));
  const before = s.mock.callsOf(TOKEN_A, "getUpdates").length;
  await quiet(200);
  assert.equal(s.mock.callsOf(TOKEN_A, "getUpdates").length, before); // no more polling for A
  await until(() => s.mock.callsOf(TOKEN_B, "getUpdates").length > 3); // B keeps going
  await s.close();
});

test("a temporary error is retried", async () => {
  const s = await setup();
  s.mock.failNext(TOKEN_A, "getUpdates", { ok: false, error_code: 502, description: "Bad Gateway" });
  s.mock.push(TOKEN_A, privateText(1, "after the error"));
  await until(() => s.events.length === 1);
  assert.ok(s.errors.some((e) => e.includes("502")));
  await s.close();
});

test("stop ends the long-poll loops quickly", async () => {
  const s = await setup({ pollSeconds: 30 });
  await quiet(50);
  const started = Date.now();
  await s.close();
  assert.ok(Date.now() - started < 1500);
});
