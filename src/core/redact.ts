// Secret masking and outgoing-text cleanup (decisions 12, 42, 44).
// Everything sent to Telegram goes through prepareOutgoing().

const MASK = "[REDACTED]";
const MIN_SECRET_LENGTH = 8; // shorter values (e.g. "true", "3000") are not masked

// Layer 2: well-known secret shapes.
const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, // Telegram bot token
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, // GitHub tokens
  /\bsk-[A-Za-z0-9_-]{20,}\b/g, // OpenAI / Anthropic style keys
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, // JWT
];

// key=value or key: value where the key looks secret. The key stays, the value goes.
const KEY_VALUE =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi;

// Layer 1: read values from .env text.
export function parseEnvValues(text: string): string[] {
  const values: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[1].trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (value.length >= MIN_SECRET_LENGTH) values.push(value);
  }
  return values;
}

export class Redactor {
  #values: string[] = [];

  // Exact secret values to mask wherever they appear (longest first).
  addValues(values: readonly string[]): void {
    const merged = new Set([...this.#values, ...values.filter((v) => v.length >= MIN_SECRET_LENGTH)]);
    this.#values = [...merged].sort((a, b) => b.length - a.length);
  }

  addEnvText(text: string): void {
    this.addValues(parseEnvValues(text));
  }

  redact(text: string): string {
    let out = text;
    for (const v of this.#values) out = out.split(v).join(MASK);
    for (const re of PATTERNS) out = out.replace(re, MASK);
    out = out.replace(KEY_VALUE, (_m, key: string, sep: string) => `${key}${sep}${MASK}`);
    return out;
  }
}

// Control characters (except newline and tab), zero-width and bidi characters.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

// "https://x" -> "https[:]//x" so Telegram does not turn it into a link (decision 44).
function defangLinks(text: string): string {
  return text.replace(/:\/\//g, "[:]//");
}

export const MAX_MESSAGE_LENGTH = 4000; // Telegram's limit is 4096

export function truncate(text: string, max = MAX_MESSAGE_LENGTH): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

// Order matters: mask secrets first, then clean the text.
export function prepareOutgoing(text: string, redactor: Redactor): string {
  const masked = redactor.redact(text);
  const clean = masked.replace(UNSAFE_CHARS, "");
  return truncate(defangLinks(clean));
}
