// Pilotwire spike 01: check the manager bot and watch for managed-bot creation.
// No dependencies. Node 22+.
//
// Usage (token is read from an environment variable, never from a file,
// and is never printed):
//   Windows PowerShell:  $env:PW_MANAGER_TOKEN="<token>"; node spike/01-manager-check.mjs
//   macOS/Linux:         PW_MANAGER_TOKEN="<token>" node spike/01-manager-check.mjs

const TOKEN = process.env.PW_MANAGER_TOKEN;
const BASE = process.env.PW_API_BASE || "https://api.telegram.org";
const POLL_SECONDS = Number(process.env.PW_POLL_SECONDS || 30);
const MAX_RUN_SECONDS = Number(process.env.PW_MAX_RUN_SECONDS || 600);

if (!TOKEN) {
  console.error("PW_MANAGER_TOKEN is not set. See the usage comment at the top of this file.");
  process.exit(1);
}

async function api(method, params = {}) {
  const res = await fetch(`${BASE}/bot${TOKEN}/${method}`, {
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

const me = await api("getMe");
console.log(`Manager bot: @${me.username} (id ${me.id})`);
console.log(`can_manage_bots: ${me.can_manage_bots === true ? "YES" : "NO"}`);
if (me.can_manage_bots !== true) {
  console.error("\nBot Management Mode is not enabled for this bot.");
  console.error("BotFather -> Open -> My Bots -> this bot -> Bot Settings -> Bot Management Mode.");
  process.exit(2);
}

const suggested = `pw_test_${Math.random().toString(36).slice(2, 8)}_bot`;
console.log("\nOpen this link on your phone (Telegram) to create a test project bot:");
console.log(`https://t.me/newbot/${me.username}/${suggested}?name=Pilotwire+Test`);
console.log("\nWaiting for events (Ctrl+C to stop)...\n");

let offset = 0;
const started = Date.now();
while (Date.now() - started < MAX_RUN_SECONDS * 1000) {
  let updates;
  try {
    updates = await api("getUpdates", {
      offset,
      timeout: POLL_SECONDS,
      allowed_updates: ["message", "callback_query", "managed_bot"],
    });
  } catch (e) {
    console.error(String(e.message));
    if (e.code === 409) {
      console.error("Another getUpdates/webhook is active for this bot. Stop it first.");
      process.exit(3);
    }
    await new Promise((r) => setTimeout(r, 3000));
    continue;
  }
  for (const u of updates) {
    offset = u.update_id + 1;
    const type = Object.keys(u).find((k) => k !== "update_id");
    console.log(`[update ${u.update_id}] type=${type}`);
    if (type === "managed_bot") {
      const created = u.managed_bot;
      console.log(`  created by user id: ${created.user?.id}`);
      console.log(`  new bot: @${created.bot?.username} (id ${created.bot?.id})`);
      try {
        const token = await api("getManagedBotToken", { user_id: created.bot.id });
        // Only report the length. The token itself is never printed or saved.
        console.log(`  getManagedBotToken: OK (token received, length ${String(token).length}, not shown)`);
      } catch (e) {
        console.log(`  getManagedBotToken: FAILED -> ${e.message}`);
      }
    }
  }
}
console.log("\nTime limit reached. Run again if needed.");
