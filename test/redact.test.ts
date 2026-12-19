import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_MESSAGE_LENGTH, Redactor, parseEnvValues, prepareOutgoing } from "../src/core/redact.ts";

// Fake secrets are assembled at runtime so secret scanners on GitHub do not
// mistake this test file for a real leak.
const j = (...p: string[]) => p.join("");
const TG_TOKEN = j("1234567890", ":", "AAFakeFakeFakeFakeFakeFakeFakeFake1");
const GH_TOKEN = j("gh", "p_", "a".repeat(36));
const AWS_KEY = j("AK", "IA", "ABCDEFGHIJKLMNOP");
const SK_KEY = j("sk", "-", "ant-", "x".repeat(30));
const JWT = j("ey", "Jhbgc1234567890", ".", "ey", "Jzdwi1234567890", ".", "sig12345678");

test("known secret shapes are masked", () => {
  const r = new Redactor();
  for (const secret of [TG_TOKEN, GH_TOKEN, AWS_KEY, SK_KEY, JWT]) {
    const out = r.redact(`before ${secret} after`);
    assert.equal(out.includes(secret), false, secret.slice(0, 6));
    assert.ok(out.includes("[REDACTED]"));
    assert.ok(out.startsWith("before "));
  }
});

test("private key blocks are masked", () => {
  const key = j("-----BEGIN ", "PRIVATE KEY-----\nabc\ndef\n-----END ", "PRIVATE KEY-----");
  const out = new Redactor().redact(`x\n${key}\ny`);
  assert.equal(out, "x\n[REDACTED]\ny");
});

test("key=value keeps the key and hides the value", () => {
  const r = new Redactor();
  assert.equal(r.redact("PASSWORD=hunter2hunter2"), "PASSWORD=[REDACTED]");
  assert.equal(r.redact('api_key: "abc 123"'), "api_key: [REDACTED]");
  assert.equal(r.redact("DB_SECRET = foo"), "DB_SECRET = [REDACTED]");
});

test("normal text is not changed", () => {
  const text = "Edited src/app.ts and ran 12 tests. All passed.";
  assert.equal(new Redactor().redact(text), text);
});

test("values from .env text are masked everywhere", () => {
  const env = [
    "# comment",
    "PORT=3000",
    "export DB_URL=postgres-internal-host-77",
    'QUOTED="a long quoted value"',
    "SHORT=abc",
    "",
  ].join("\n");
  assert.deepEqual(parseEnvValues(env).sort(), ["a long quoted value", "postgres-internal-host-77"].sort());
  const r = new Redactor();
  r.addEnvText(env);
  const out = r.redact("connect to postgres-internal-host-77 and a long quoted value on port 3000, abc");
  assert.equal(out, "connect to [REDACTED] and [REDACTED] on port 3000, abc");
});

test("longer secrets win over their shorter parts", () => {
  const r = new Redactor();
  r.addValues(["supersecret", "supersecret-extended"]);
  assert.equal(r.redact("x supersecret-extended y"), "x [REDACTED] y");
});

test("outgoing text: control and bidi characters are removed, newline kept", () => {
  const out = prepareOutgoing("a\u0000b\u202Ec\u200Bd\u001Be\nf\tg", new Redactor());
  assert.equal(out, "abcde\nf\tg");
});

test("outgoing text: links are defanged", () => {
  const out = prepareOutgoing("see https://example.com/a and http://x.y", new Redactor());
  assert.equal(out, "see https[:]//example.com/a and http[:]//x.y");
});

test("outgoing text: secrets are masked before anything else", () => {
  const out = prepareOutgoing(`token ${TG_TOKEN} at https://x.y`, new Redactor());
  assert.equal(out.includes(TG_TOKEN), false);
  assert.ok(out.includes("[REDACTED]"));
});

test("outgoing text: long text is truncated to the limit", () => {
  const out = prepareOutgoing("a".repeat(MAX_MESSAGE_LENGTH + 500), new Redactor());
  assert.equal(out.length, MAX_MESSAGE_LENGTH);
  assert.ok(out.endsWith("…"));
});
