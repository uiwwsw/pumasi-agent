// Hiding keys in text. No file system here, so the web version uses the same rules.

// The only names the window may write. Anything else is rejected.
const SECRET_NAMES = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "NVIDIA_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "AURORA_OPENAI_COMPAT_KEY",
];

/** Replace every secret value (and anything key-shaped) in text that may reach the window. */
// `patterns: false` replaces only the exact saved values, for model answers that may quote example keys.
function redact(text, env, { patterns = true } = {}) {
  let s = String(text ?? "");
  for (const name of SECRET_NAMES) {
    const v = env?.[name];
    if (typeof v === "string" && v.length >= 8)
      s = s.split(v).join("[키 숨김]");
  }
  if (!patterns) return s;
  return s
    .replace(/\b(sk|rk|pk)-[A-Za-z0-9_-]{8,}/g, "[키 숨김]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[키 숨김]")
    .replace(/\bnvapi-[A-Za-z0-9_-]{8,}/g, "[키 숨김]")
    .replace(/\b(gsk|xai)_[A-Za-z0-9]{8,}/g, "[키 숨김]")
    .replace(/(Bearer\s+)[^\s"']{8,}/gi, "$1[키 숨김]");
}

module.exports = { redact, SECRET_NAMES };
