/**
 * Applink API Client (server-side only).
 * Matches Applink JSON-over-HTTPS contract: string-only values, `tel:` addressing,
 * `statusCode` branching (Applink returns HTTP 200 on errors), no retries on CaaS.
 */
import { randomUUID } from "node:crypto";
import { config, requireEndpoint } from "../config.js";
import { store } from "../store.js";
import { log } from "../log.js";

const TIMEOUT_MS = 15_000;
const API_VERSION = "1.0";
const CURRENCY = "BDT";
const USSD_MAX = 182;

const TRANSIENT = new Set(["E1318", "E1319", "E1341", "E1601", "E1602", "E1603"]);

export class ApplinkError extends Error {
  constructor(statusCode, statusDetail, service) {
    super(`[${statusCode}] ${statusDetail} (${service})`);
    this.name = "ApplinkError";
    this.statusCode = statusCode;
    this.statusDetail = statusDetail;
    this.service = service;
  }
  get retryable() { return TRANSIENT.has(this.statusCode); }
}

export function toTelAddress(msisdn) {
  const t = String(msisdn ?? "").trim();
  if (!t) throw new Error("[applink] Empty subscriber address");
  if (t.toLowerCase().startsWith("tel:")) return `tel:${t.slice(4).replace(/[\s+]/g, "")}`;
  let d = t.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = `880${d.slice(1)}`;
  return `tel:${d}`;
}

export function isValidBdMobile(input) {
  const d = String(input ?? "").replace(/[\s()-]/g, "").replace(/^\+/, "");
  return /^(?:880|0)1[3-9]\d{8}$/.test(d);
}

export function displayPhone(tel) {
  const b = String(tel || "").replace(/^tel:/i, "");
  return b.startsWith("880") ? `0${b.slice(3)}` : b;
}

export function maskAddress(address) {
  const body = String(address).replace(/^tel:/i, "");
  if (body.length <= 6) return "tel:***";
  return `tel:${body.slice(0, 3)}${"*".repeat(body.length - 6)}${body.slice(-3)}`;
}

export function generateExternalTrxId() {
  return randomUUID().replace(/-/g, "");
}

export function formatAmount(amount) {
  const s = String(amount).trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m || /^0+(\.0+)?$/.test(s)) throw new Error(`[applink] invalid amount "${amount}"`);
  return `${m[1]}.${(m[2] ?? "").padEnd(2, "0")}`;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

async function post(service, url, body, acceptedCodes = []) {
  const parsed = new URL(url);
  if (parsed.protocol === "http:" && !LOOPBACK.has(parsed.hostname)) {
    throw new Error(`[applink] ${url} is not HTTPS. Plain HTTP is only allowed to the local simulator.`);
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=utf-8" },
    body: JSON.stringify({ applicationId: config.applicationId, password: config.password, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(`[applink] Non-JSON response (HTTP ${res.status}) from ${service}`);
  }
  const code = String(data?.statusCode ?? "");
  log.info("applink.call", { service, statusCode: code, requestId: data?.requestId });
  if (code === "S1000" || acceptedCodes.includes(code)) return data;
  throw new ApplinkError(code || "UNKNOWN", String(data?.statusDetail ?? ""), service);
}

async function withRetry(fn, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (err) {
      last = err;
      const transient = err instanceof ApplinkError ? err.retryable : /fetch failed/i.test(err.message);
      if (!transient || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 300 * 2 ** i));
    }
  }
  throw last;
}

function resolveSubscriberAddress(m){const t=toTelAddress(m);return store.data.maskedIds?.[t]||t;}

export function sendSms(to, message, options = {}) {
  const recipients = (Array.isArray(to) ? to : [to]).map(resolveSubscriberAddress);
  if (recipients.includes("tel:all")) throw new Error("[applink] tel:all broadcast blocked here.");
  return withRetry(() =>
    post("sms-send", requireEndpoint("smsSend"), {
      version: API_VERSION,
      message,
      destinationAddresses: recipients,
      ...options,
    })
  );
}

export function sendUssd({ sessionId, destinationAddress, message, operation }) {
  return withRetry(() =>
    post("ussd-send", requireEndpoint("ussdSend"), {
      version: API_VERSION,
      message: message.length > USSD_MAX ? message.slice(0, USSD_MAX - 1) + "…" : message,
      sessionId,
      ussdOperation: operation,
      destinationAddress: toTelAddress(destinationAddress),
      encoding: "440",
    })
  );
}

export function register(subscriberId) {
  return post("subscription-register", requireEndpoint("subscriptionSend"), {
    subscriberId: resolveSubscriberAddress(subscriberId),
    action: "1",
  });
}

export function unregister(subscriberId) {
  return post("subscription-unregister", requireEndpoint("subscriptionSend"), {
    subscriberId: resolveSubscriberAddress(subscriberId),
    action: "0",
  });
}

export async function queryBase() {
  const res = await post("subscription-query-base", requireEndpoint("subscriptionQueryBase"), {});
  return { ...res, size: Number.parseInt(String(res.baseSize ?? "0"), 10) || 0 };
}

export function requestOtp({ subscriberId, metaData }) {
  return post("otp-request", requireEndpoint("otpRequest"), {
    subscriberId: resolveSubscriberAddress(subscriberId),
    ...(metaData ? { applicationMetaData: metaData } : {}),
  });
}

export function verifyOtp({ referenceNo, otp }) {
  return post("otp-verify", requireEndpoint("otpVerify"), { referenceNo, otp: String(otp) });
}

export function startCharge({ subscriberId, amount, externalTrxId }) {
  if (!externalTrxId) throw new Error("[applink] externalTrxId must be persisted first");
  return post(
    "caas-otp-generation",
    requireEndpoint("caasOtpGeneration"),
    {
      externalTrxId,
      amount: formatAmount(amount),
      paymentInstrumentName: "Mobile Account",
      subscriberId: resolveSubscriberAddress(subscriberId),
      Currency: CURRENCY,
    },
    ["P1003"]
  );
}

export function confirmCharge({ requestCorrelator, otp, subscriberId }) {
  if (!requestCorrelator) throw new Error("[applink] requestCorrelator is required");
  return post("caas-otp-verify", requireEndpoint("caasOtpVerify"), {
    referenceNo: requestCorrelator,
    otp: String(otp),
    sourceAddress: resolveSubscriberAddress(subscriberId),
  });
}

export const CURRENCY_CODE = CURRENCY;
