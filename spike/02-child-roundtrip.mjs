// Pilotwire spike 02: full round trip with a NEW project bot.
//  1. Manager bot waits for you to create a project bot via a link.
//  2. Gets the child token (kept in memory only, never printed or saved).
//  3. Child bot tries to message you first, silently, with Approve/Reject buttons.
//     -> tells us whether "Start" is needed (AUTO_OPEN yes/no).
//  4. Waits for your button tap. Only the creating user's taps are accepted.
//
// Usage:
//   Windows PowerShell:  $env:PW_MANAGER_TOKEN="<token>"; node spike/02-child-roundtrip.mjs
//   macOS/Linux:         PW_MANAGER_TOKEN="<token>" node spike/02-child-roundtrip.mjs

const MANAGER_TOKEN = process.env.PW_MANAGER_TOKEN;
const BASE = process.env.PW_API_BASE || "https://api.telegram.org";
const POLL = Number(process.env.PW_POLL_SECONDS || 30);
const MAX_SECONDS = Number(process.env.PW_MAX_RUN_SECONDS || 900);
const deadline = Date.now() + MAX_SECONDS * 1000;

if (!MANAGER_TOKEN) {
  console.error("PW_MANAGER_TOKEN is not set. See the usage comment at the top of this file.");
  process.exit(1);
}

async function api(token, method, params = {}) {
  const res = await fetch(`${BASE}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    const err = new Error(`${method} failed: ${data.error_code ?? res.status} ${data.description ?? ""}`);
    err.code = data.error_code;
    throw err;
  }
  return data.result;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Long-poll one bot until pick(update) returns something, or the deadline passes.
async function waitFor(token, allowed, pick) {
  let offset = 0;
  while (Date.now() < deadline) {
    let updates;
    try {
      updates = await api(token, "getUpdates", { offset, timeout: POLL, allowed_updates: allowed });
    } catch (e) {
      console.error(String(e.message));
      if (e.code === 409) throw new Error("Another poller/webhook is active for this bot. Stop it first.");
      await sleep(3000);
      continue;
    }
    for (const u of updates) {
      offset = u.update_id + 1;
      const found = pick(u);
      if (found) {
        // Acknowledge so the update is not delivered again.
        await api(token, "getUpdates", { offset, timeout: 0, allowed_updates: allowed }).catch(() => {});
        return found;
      }
    }
  }
  throw new Error("Time limit reached.");
}

// ---- Step 1: manager bot ----
const me = await api(MANAGER_TOKEN, "getMe");
if (me.can_manage_bots !== true) {
  console.error("Bot Management Mode is not enabled for the manager bot.");
  process.exit(2);
}
const suggested = `pw_rt_${Math.random().toString(36).slice(2, 8)}_bot`;
console.log("Step 1. Open this link in Telegram on your phone and confirm:");
console.log(`https://t.me/newbot/${me.username}/${suggested}?name=Pilotwire+Roundtrip\n`);

const created = await waitFor(MANAGER_TOKEN, ["managed_bot"], (u) =>
  u.managed_bot ? u.managed_bot : null,
);
const ownerId = created.user?.id;
const childId = created.bot?.id;
console.log(`Project bot created: @${created.bot?.username}`);

// ---- Step 2: child token (memory only) ----
const childToken = await api(MANAGER_TOKEN, "getManagedBotToken", { user_id: childId });
console.log("Child token received (kept in memory, not shown).\n");

// ---- Step 3: can the bot message the owner first? ----
const keyboard = {
  inline_keyboard: [[
    { text: "Approve", callback_data: "pw:approve" },
    { text: "Reject", callback_data: "pw:reject" },
  ]],
};
async function sendTest() {
  return api(childToken, "sendMessage", {
    chat_id: ownerId,
    text: "Pilotwire spike: approve this fake action?",
    disable_notification: true,
    reply_markup: keyboard,
  });
}

let autoOpen = false;
try {
  await sendTest();
  autoOpen = true;
} catch (e) {
  console.log(`First message failed: ${e.message}`);
  console.log("\nStep 2. Open the new bot's chat in Telegram and press START.");
  console.log("Waiting for your /start ...\n");
  await waitFor(childToken, ["message"], (u) =>
    u.message?.from?.id === ownerId && u.message?.text?.startsWith("/start") ? true : null,
  );
  await sendTest();
}
console.log(`AUTO_OPEN: ${autoOpen ? "YES (bot could message first, no Start needed)" : "NO (Start was needed)"}`);
console.log("The message was sent SILENTLY (disable_notification). Check: no sound or vibration?");
console.log("\nStep 3. Tap Approve or Reject on your phone.\n");

// ---- Step 4: only the owner's tap is accepted ----
const tap = await waitFor(childToken, ["callback_query"], (u) => {
  const q = u.callback_query;
  if (!q) return null;
  if (q.from?.id !== ownerId) {
    console.log("Ignored a tap from a non-allowlisted user.");
    return null;
  }
  return q;
});
await api(childToken, "answerCallbackQuery", { callback_query_id: tap.id, text: "Received" });
await api(childToken, "editMessageText", {
  chat_id: ownerId,
  message_id: tap.message.message_id,
  text: `Decision recorded: ${tap.data === "pw:approve" ? "APPROVED" : "REJECTED"} (spike only, nothing was executed)`,
});
console.log(`Button flow OK: ${tap.data}`);
console.log("\nDONE. Report: AUTO_OPEN value, and whether the message was silent.");
