/** Structured logger that redacts secrets and masks subscriber numbers. */
const SECRET_KEYS = new Set(["password", "otp", "referenceNo", "requestCorrelator"]);

function sanitize(val) {
  if (!val || typeof val !== "object") {
    if (typeof val === "string" && /^tel:\d{8,}$/.test(val)) {
      const b = val.slice(4);
      return `tel:${b.slice(0, 3)}***${b.slice(-3)}`;
    }
    return val;
  }
  const out = Array.isArray(val) ? [] : {};
  for (const [k, v] of Object.entries(val)) out[k] = SECRET_KEYS.has(k) ? "[redacted]" : sanitize(v);
  return out;
}

function write(level, event, data) {
  const line = { t: new Date().toISOString(), level, event, ...sanitize(data ?? {}) };
  (level === "error" ? console.error : console.log)(JSON.stringify(line));
}

export const log = {
  info: (e, d) => write("info", e, d),
  warn: (e, d) => write("warn", e, d),
  error: (e, d) => write("error", e, d),
};
