#!/usr/bin/env node
/**
 * Local Banglalink / Applink Simulator for GramSheba (Alternative Mode before API approval).
 * Implements all 5 Applink APIs with strict string-only validation and fires real callbacks.
 */
import http from "node:http";
import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";

if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(".env");
}

const PORT = Number(process.env.SIM_PORT || 8089);
const CALLBACK_BASE = (process.env.SIM_CALLBACK_BASE || "http://127.0.0.1:3000/api/applink").replace(/\/+$/, "");
const APP_ID = process.env.APPLINK_APP_ID || "APP_000000";
const PASSWORD = process.env.APPLINK_PASSWORD || "mock-password";

const state = { inbox: {}, ussd: {}, subs: new Set(), otps: {}, apiLog: [] };

function record(dir, endpoint, summary, statusCode = "S1000") {
  state.apiLog.unshift({ at: new Date().toISOString(), dir, endpoint, statusCode, summary });
  if (state.apiLog.length > 60) state.apiLog.length = 60;
}

function pushSms(tel, message, from = "GramSheba") {
  state.inbox[tel] ??= [];
  state.inbox[tel].unshift({ at: new Date().toISOString(), from, message });
  if (state.inbox[tel].length > 50) state.inbox[tel].length = 50;
}

function normTel(msisdn) {
  const t = String(msisdn || "").trim();
  if (t.startsWith("tel:")) return t;
  let d = t.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (d.startsWith("0")) d = `880${d.slice(1)}`;
  return `tel:${d}`;
}

function summarize(path, b) {
  if (path.includes("ussd")) return `${b.ussdOperation} ${b.sourceAddress || b.destinationAddress}: "${String(b.message || "").slice(0, 44)}"`;
  if (path.includes("sms")) return `${b.sourceAddress || b.destinationAddresses?.[0]}: "${String(b.message || "").slice(0, 44)}"`;
  if (path.includes("subscription")) return `${b.subscriberId || "base"} ${b.status || (b.action === "1" ? "register" : "unregister")}`;
  if (path.includes("otp")) return `${b.subscriberId || b.sourceAddress || "verify"}`;
  if (path.includes("caas")) return `${b.externalTrxId || ""} BDT ${b.amount || b.paidAmount || ""}`.trim();
  return path;
}

async function fireCallback(path, payload) {
  record("IN", `/api/applink${path}`, summarize(path, payload), "S1000");
  try {
    await fetch(`${CALLBACK_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=utf-8" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error(`[sim] callback ${path} failed:`, err.message);
  }
}

const send = (res, status, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json;charset=utf-8", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
};

const readJson = (req) => new Promise((resolve, reject) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
});

const validateStrings = (obj, keys) => {
  for (const k of keys) if (typeof obj[k] !== "string" || !obj[k]) return `Missing/non-string field: ${k}`;
  return null;
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  try {
    if (req.method === "GET" && p === "/sim/state") {
      const tel = url.searchParams.get("tel") ? normTel(url.searchParams.get("tel")) : null;
      return send(res, 200, {
        ussd: tel ? state.ussd[tel] || null : null,
        inbox: tel ? state.inbox[tel] || [] : [],
        subscribed: tel ? state.subs.has(tel) : false,
        apiLog: state.apiLog,
      });
    }

    if (req.method === "POST" && p === "/sim/ussd") {
      const { msisdn, input, init } = await readJson(req);
      const tel = normTel(msisdn);
      const cur = state.ussd[tel];
      const sessionId = init || !cur?.open ? String(Date.now()) + String(randomInt(100, 999)) : cur.sessionId;
      const op = init || !cur?.open ? "mo-init" : "mo-cont";
      state.ussd[tel] = { sessionId, message: "Waiting...", open: true };
      await fireCallback("/ussd/receive", {
        version: "1.0",
        applicationId: APP_ID,
        message: String(input || "*213*8#"),
        requestId: String(Date.now()) + String(randomInt(100, 999)),
        sessionId,
        ussdOperation: op,
        sourceAddress: tel,
        vlrAddress: tel,
        encoding: "440",
      });
      for (let i = 0; i < 20; i++) {
        if (state.ussd[tel]?.message !== "Waiting...") break;
        await new Promise((r) => setTimeout(r, 25));
      }
      return send(res, 200, { ussd: state.ussd[tel], inbox: state.inbox[tel] || [] });
    }

    if (req.method === "POST" && p === "/sim/sms") {
      const { msisdn, message } = await readJson(req);
      const tel = normTel(msisdn);
      await fireCallback("/sms/receive", {
        version: "1.0",
        applicationId: APP_ID,
        sourceAddress: tel,
        message: String(message || ""),
        requestId: String(Date.now()) + String(randomInt(100, 999)),
        encoding: "0",
      });
      await new Promise((r) => setTimeout(r, 120));
      return send(res, 200, { ok: true, inbox: state.inbox[tel] || [] });
    }

    if (req.method !== "POST") return send(res, 404, { error: "Not found" });
    const b = await readJson(req);

    if (p === "/sms/send") {
      const err = validateStrings(b, ["applicationId", "password", "version", "message"]);
      if (err || !Array.isArray(b.destinationAddresses)) return send(res, 200, { statusCode: "E1312", statusDetail: err || "bad destinationAddresses" });
      const requestId = String(Date.now());
      for (const addr of b.destinationAddresses) pushSms(addr, b.message);
      record("OUT", p, summarize(p, b), "S1000");
      return send(res, 200, {
        version: "1.0",
        requestId,
        destinationResponses: b.destinationAddresses.map((address) => ({ timeStamp: new Date().toISOString(), address, messageId: requestId, statusCode: "S1000", statusDetail: "Success" })),
        statusCode: "S1000",
        statusDetail: "Success.",
      });
    }

    if (p === "/ussd/send") {
      const err = validateStrings(b, ["applicationId", "password", "version", "message", "sessionId", "ussdOperation", "destinationAddress"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      state.ussd[b.destinationAddress] = { sessionId: b.sessionId, message: b.message, open: b.ussdOperation !== "mt-fin" };
      record("OUT", p, summarize(p, b), "S1000");
      return send(res, 200, { version: "1.0", requestId: String(Date.now()), statusCode: "S1000", statusDetail: "Success." });
    }

    if (p === "/subscription/send") {
      const err = validateStrings(b, ["applicationId", "password", "subscriberId", "action"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      const status = b.action === "1" ? "REGISTERED" : "UNREGISTERED";
      if (b.action === "1") state.subs.add(b.subscriberId); else state.subs.delete(b.subscriberId);
      record("OUT", p, summarize(p, b), "S1000");
      setTimeout(() => fireCallback("/subscription/notify", {
        timeStamp: new Date().toISOString().replace(/\D/g, "").slice(0, 14),
        version: "1.0", applicationId: APP_ID, password: PASSWORD, subscriberId: b.subscriberId, frequency: "daily", status,
      }), 70);
      return send(res, 200, { version: "1.0", statusCode: "S1000", statusDetail: "Success.", subscriptionStatus: status });
    }

    if (p === "/subscription/query-base") {
      record("OUT", p, `baseSize=${state.subs.size}`, "S1000");
      return send(res, 200, { version: "1.0", statusCode: "S1000", statusDetail: "Success.", baseSize: String(state.subs.size) });
    }

    if (p === "/otp/request") {
      const err = validateStrings(b, ["applicationId", "password", "subscriberId"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      const referenceNo = String(Date.now()) + String(randomInt(1000, 9999));
      const otp = String(randomInt(100000, 999999));
      state.otps[referenceNo] = { tel: b.subscriberId, otp, type: "sub" };
      pushSms(b.subscriberId, `Applink OTP for GramSheba Pro: ${otp} (valid 5 min)`, "Banglalink");
      record("OUT", p, summarize(p, b), "S1000");
      return send(res, 200, { version: "1.0", statusCode: "S1000", referenceNo, statusDetail: "Success" });
    }

    if (p === "/otp/verify") {
      const err = validateStrings(b, ["applicationId", "password", "referenceNo", "otp"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      const entry = state.otps[b.referenceNo];
      if (!entry) return send(res, 200, { statusCode: "E1855", statusDetail: "Invalid reference number." });
      if (entry.otp !== b.otp) return send(res, 200, { statusCode: "E1850", statusDetail: "Invalid OTP." });
      delete state.otps[b.referenceNo];
      state.subs.add(entry.tel);
      record("OUT", p, `verified ${entry.tel}`, "S1000");
      setTimeout(() => fireCallback("/subscription/notify", {
        timeStamp: new Date().toISOString().replace(/\D/g, "").slice(0, 14),
        version: "1.0", applicationId: APP_ID, password: PASSWORD, subscriberId: entry.tel, frequency: "daily", status: "REGISTERED",
      }), 60);
      return send(res, 200, { version: "1.0", statusCode: "S1000", subscriptionStatus: "REGISTERED", statusDetail: "Success", subscriberId: entry.tel });
    }

    if (p === "/caas/direct/debit") {
      const err = validateStrings(b, ["applicationId", "password", "externalTrxId", "amount", "subscriberId", "Currency"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      const requestCorrelator = "880" + String(Date.now()) + String(randomInt(100000, 999999));
      const internalTrxId = String(Date.now()) + String(randomInt(100, 999));
      const otp = String(randomInt(100000, 999999));
      state.otps[requestCorrelator] = { tel: b.subscriberId, otp, type: "caas", externalTrxId: b.externalTrxId, internalTrxId, amount: b.amount };
      pushSms(b.subscriberId, `Banglalink payment OTP: ${otp} to pay BDT ${b.amount} to GramSheba.`, "Banglalink");
      record("OUT", p, summarize(p, b), "P1003");
      return send(res, 200, {
        timeStamp: new Date().toISOString(), externalTrxId: b.externalTrxId,
        statusDetail: "Request successfully proceed. OTP will send to user.", requestCorrelator, internalTrxId, statusCode: "P1003",
      });
    }

    if (p === "/caas/otp/verify") {
      const err = validateStrings(b, ["applicationId", "password", "referenceNo", "otp", "sourceAddress"]);
      if (err) return send(res, 200, { statusCode: "E1312", statusDetail: err });
      const entry = state.otps[b.referenceNo];
      if (!entry || entry.type !== "caas") return send(res, 200, { statusCode: "E1855", statusDetail: "Invalid referenceNo." });
      if (entry.otp !== b.otp) return send(res, 200, { statusCode: "E1850", statusDetail: "Invalid OTP." });
      delete state.otps[b.referenceNo];
      record("OUT", p, `charged BDT ${entry.amount} (${entry.externalTrxId})`, "S1000");
      setTimeout(() => fireCallback("/caas/charging-notification", {
        timeStamp: new Date().toISOString(), TotalAmount: entry.amount, externalTrxId: entry.externalTrxId,
        balanceDue: "0", statusDetail: "Request was Successfully processed, Due amount fully paid.",
        currency: "BDT", version: "1.0", internalTrxId: entry.internalTrxId, paidAmount: entry.amount, referenceId: b.referenceNo, statusCode: "S1000",
      }), 70);
      return send(res, 200, { statusCode: "S1000", statusDetail: "Success." });
    }

    send(res, 404, { statusCode: "E1309", statusDetail: `Unknown endpoint ${p}` });
  } catch (err) {
    send(res, 400, { statusCode: "E1312", statusDetail: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[GramSheba Banglalink Simulator] http://127.0.0.1:${PORT} -> callbacks to ${CALLBACK_BASE}`);
});
