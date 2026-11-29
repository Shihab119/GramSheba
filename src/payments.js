/**
 * Monetization for all 3 GramSheba services:
 *  - Subscription API (BDT 2/day GramSheba Pro: Verified Worker + Daily Farmer Price/Weather SMS)
 *  - OTP API (Web portal subscription activation)
 *  - CaaS 2-Step Charging API (P1003 -> OTP verify -> charging-notification settlement)
 */
import { randomBytes } from "node:crypto";
import { store } from "./store.js";
import * as applink from "./applink/client.js";
import { sms, T } from "./notify.js";
import { log } from "./log.js";

export const PRODUCTS = {
  verified_lead: {
    id: "verified_lead",
    service: "Mistri Sheba",
    name: "Express Verified Mistri Lead",
    amount: "5.00",
    description: "Priority verified Electrician/Plumber contact & instant SMS dispatch.",
  },
  lost_broadcast: {
    id: "lost_broadcast",
    service: "Harano/Pawa",
    name: "Priority Lost & Found Alert",
    amount: "10.00",
    description: "Priority NID/Certificate match alert & area-wide finder notification.",
  },
  machinery_token: {
    id: "machinery_token",
    service: "Krishi Sheba",
    name: "Agri-Machinery Priority Booking",
    amount: "15.00",
    description: "Reserve a Tractor/Harvester/Pump slot with guaranteed owner callback.",
  },
};

export function recordConsent(tel, channel, text, farmerArea = null) {
  const s = store.data.subscriptions[tel] || { status: "INITIAL" };
  s.consent = { at: new Date().toISOString(), channel, text };
  if (farmerArea) s.farmerArea = farmerArea;
  store.data.subscriptions[tel] = s;
  store.save();
}

export function mirrorSubscription(tel, status, frequency) {
  const s = store.data.subscriptions[tel] || {};
  s.status = String(status).trim().toUpperCase().replace(/\.$/, "");
  s.frequency = frequency || s.frequency || "daily";
  s.updatedAt = new Date().toISOString();
  store.data.subscriptions[tel] = s;
  if (store.data.workers[tel]) {
    store.data.workers[tel].verified = s.status.startsWith("REGISTERED");
  }
  store.save();
}

export function isSubscribed(tel) {
  return String(store.data.subscriptions[tel]?.status || "").startsWith("REGISTERED");
}

/* ── CaaS 2-Step Charging ────────────────────────────────────────────────── */

export async function initiatePurchase({ msisdn, productId, consentText }) {
  const product = PRODUCTS[productId];
  if (!product) throw new Error("Unknown product");
  const tel = applink.toTelAddress(msisdn);

  const externalTrxId = applink.generateExternalTrxId();
  const row = {
    externalTrxId,
    tel,
    productId: product.id,
    productName: product.name,
    service: product.service,
    amount: product.amount,
    currency: applink.CURRENCY_CODE,
    consent: { at: new Date().toISOString(), text: consentText || `Web CaaS ${product.name} BDT ${product.amount}` },
    state: "PENDING",
    requestCorrelator: null,
    internalTrxId: null,
    paidAmount: null,
    fulfilled: false,
    createdAt: new Date().toISOString(),
  };
  store.data.charges[externalTrxId] = row;
  store.save();

  const res = await applink.startCharge({ subscriberId: tel, amount: product.amount, externalTrxId });
  if (res.externalTrxId && res.externalTrxId !== externalTrxId) {
    throw new Error("Mismatched externalTrxId echoed by Applink");
  }
  row.requestCorrelator = res.requestCorrelator;
  row.internalTrxId = res.internalTrxId || null;
  row.state = "OTP_SENT"; // P1003 — nothing charged yet
  store.save();

  return { externalTrxId, statusCode: res.statusCode, amount: product.amount, productName: product.name };
}

export async function confirmPurchase({ externalTrxId, otp }) {
  const row = store.data.charges[externalTrxId];
  if (!row) throw new Error("Transaction not found");
  if (row.state === "SETTLED") return { state: "SETTLED", alreadyFulfilled: true };
  if (!row.requestCorrelator) throw new Error("Missing requestCorrelator");

  const res = await applink.confirmCharge({
    requestCorrelator: row.requestCorrelator,
    otp,
    subscriberId: row.tel,
  });
  row.state = "VERIFIED_AWAITING_NOTIFICATION";
  row.verifiedAt = new Date().toISOString();
  store.save();
  return { state: row.state, statusCode: res.statusCode, externalTrxId };
}

export async function settleCharge(payload) {
  const row = store.data.charges[payload.externalTrxId];
  if (!row || row.fulfilled) return;

  row.internalTrxId = payload.internalTrxId || row.internalTrxId;
  row.paidAmount = payload.paidAmount;
  row.balanceDue = payload.balanceDue;
  row.finalStatusCode = payload.statusCode;

  const expectedPoisha = Math.round(Number(row.amount) * 100);
  const paidPoisha = Math.round(Number(payload.paidAmount || 0) * 100);

  if (payload.statusCode === "S1000" && paidPoisha >= expectedPoisha) {
    row.state = "SETTLED";
    row.fulfilled = true;
    row.settledAt = new Date().toISOString();
    await sms(row.tel, T.receipt(row.productName, row.amount));
    log.info("caas.settled", { externalTrxId: row.externalTrxId, productId: row.productId });
  } else {
    row.state = "FAILED";
    log.warn("caas.failed", { externalTrxId: row.externalTrxId, statusCode: payload.statusCode });
  }
  store.save();
}

export function getCharge(externalTrxId) {
  const row = store.data.charges[externalTrxId];
  if (!row) return null;
  const { requestCorrelator: _omit, ...safe } = row;
  return safe;
}

/* ── OTP Web Subscription Activation ─────────────────────────────────────── */

const otpSessions = new Map();
const OTP_TTL_MS = 5 * 60 * 1000;

export async function startWebOtp({ msisdn, farmerArea, consentText }) {
  const tel = applink.toTelAddress(msisdn);
  const res = await applink.requestOtp({
    subscriberId: tel,
    metaData: { client: "WEBAPP", device: "Browser", os: "Web", appCode: "gramsheba" },
  });
  const sessionToken = randomBytes(16).toString("hex");
  otpSessions.set(sessionToken, {
    tel,
    farmerArea: farmerArea || "Bogura",
    referenceNo: res.referenceNo,
    consentText,
    attempts: 0,
    expiresAt: Date.now() + OTP_TTL_MS,
  });
  return { sessionToken, expiresInSec: 300 };
}

export async function verifyWebOtp({ sessionToken, otp }) {
  const s = otpSessions.get(sessionToken);
  if (!s) throw new Error("OTP session not found");
  if (Date.now() > s.expiresAt) { otpSessions.delete(sessionToken); throw new Error("OTP expired."); }
  if (s.attempts >= 5) { otpSessions.delete(sessionToken); throw new Error("Too many attempts."); }
  s.attempts += 1;

  const res = await applink.verifyOtp({ referenceNo: s.referenceNo, otp });
  otpSessions.delete(sessionToken);

  const subscriberId = res.subscriberId || s.tel;
  recordConsent(subscriberId, "web-otp", s.consentText || "Web OTP GramSheba Pro", s.farmerArea);
  if (res.subscriptionStatus) mirrorSubscription(subscriberId, res.subscriptionStatus, "daily");
  return { subscriptionStatus: res.subscriptionStatus, subscriberId: applink.maskAddress(subscriberId) };
}
