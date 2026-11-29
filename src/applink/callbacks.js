/**
 * All 5 Applink inbound callback routes for GramSheba.
 * Ack-first HTTP 200 S1000, schema validation, deduplication, secret redaction.
 */
import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { store } from "../store.js";
import { sendUssd, toTelAddress } from "./client.js";
import { handleUssd } from "../ussd.js";
import { handleMoSms } from "../sms-commands.js";
import * as Pay from "../payments.js";
import { sms, T } from "../notify.js";
import { log } from "../log.js";

const ACK = Object.freeze({ statusCode: "S1000", statusDetail: "Success" });

function enqueue(name, fn) {
  setImmediate(async () => {
    try { await fn(); } catch (err) {
      log.error(`callback.${name}.error`, { error: err.message, statusCode: err.statusCode });
    }
  });
}

function appIdMatches(b) {
  return !b?.applicationId || b.applicationId === config.applicationId;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ""));
  const bb = Buffer.from(String(b ?? ""));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function applinkCallbacks() {
  const r = Router();

  r.post("/ussd/receive", (req, res) => {
    res.status(200).json(ACK);
    const b = req.body;
    if (!b || !b.sessionId || !b.sourceAddress || !b.ussdOperation || !appIdMatches(b)) return;
    const key = `ussd:${b.requestId || `${b.sessionId}:${b.ussdOperation}:${Date.now()}`}`;
    if (!store.firstTime(key)) return;
    log.info("callback.ussd.receive", { requestId: b.requestId, sessionId: b.sessionId, op: b.ussdOperation });

    enqueue("ussd", async () => {
      const tel = toTelAddress(b.sourceAddress);
      const screen = await handleUssd({ sessionId: String(b.sessionId), tel, input: b.message, operation: b.ussdOperation });
      await sendUssd({
        sessionId: String(b.sessionId),
        destinationAddress: tel,
        message: screen.message,
        operation: screen.end ? "mt-fin" : "mt-cont",
      });
    });
  });

  r.post("/sms/receive", (req, res) => {
    res.status(200).json(ACK);
    const b = req.body;
    if (!b || !b.sourceAddress || typeof b.message !== "string" || !appIdMatches(b)) return;
    const key = `mo:${b.requestId || `${b.sourceAddress}:${Date.now()}`}`;
    if (!store.firstTime(key)) return;
    log.info("callback.sms_mo", { requestId: b.requestId, sourceAddress: b.sourceAddress });
    enqueue("sms_mo", () => handleMoSms({ tel: toTelAddress(b.sourceAddress), message: b.message }));
  });

  r.post("/sms/report", (req, res) => {
    res.status(200).json(ACK);
    const b = req.body;
    if (!b?.requestId) return;
    if (!store.firstTime(`dlr:${b.requestId}:${b.deliveryStatus || ""}`)) return;
    log.info("callback.sms_dlr", { requestId: b.requestId, deliveryStatus: b.deliveryStatus });
  });

  r.post("/subscription/notify", (req, res) => {
    res.status(200).json(ACK);
    const b = req.body;
    if (!b || !b.subscriberId || !b.status || !appIdMatches(b)) return;
    if (b.password && !safeEqual(b.password, config.password)) return;
    if (!store.firstTime(`sub:${b.subscriberId}:${b.status}:${b.timeStamp || ""}`)) return;
    log.info("callback.sub.notify", { subscriberId: b.subscriberId, status: b.status });

    enqueue("sub", async () => {
      const tel = toTelAddress(b.subscriberId);
      const prev = Pay.isSubscribed(tel);
      Pay.mirrorSubscription(tel, b.status, b.frequency);
      const now = Pay.isSubscribed(tel);
      if (!prev && now) await sms(tel, T.subscribed());
      if (prev && !now) await sms(tel, T.unsubscribed());
    });
  });

  r.post("/caas/charging-notification", (req, res) => {
    res.status(200).json(ACK);
    const b = req.body;
    if (!b || !b.externalTrxId || !b.statusCode) return;
    if (!store.firstTime(`caas:${b.externalTrxId}:${b.statusCode}`)) return;
    log.info("callback.caas.notify", { externalTrxId: b.externalTrxId, statusCode: b.statusCode, paidAmount: b.paidAmount });
    enqueue("caas", () => Pay.settleCharge(b));
  });

  return r;
}
