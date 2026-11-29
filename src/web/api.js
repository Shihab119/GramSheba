/**
 * GramSheba Web Portal REST API.
 * All Applink calls remain strictly server-side.
 */
import { Router } from "express";
import { config, usingSimulator } from "../config.js";
import * as applink from "../applink/client.js";
import * as Labor from "../services/labor.js";
import * as LF from "../services/lostfound.js";
import * as Agri from "../services/agri.js";
import * as Pay from "../payments.js";
import { store } from "../store.js";

const otpRate = new Map();
function allowOtp(key) {
  const now = Date.now();
  const hits = (otpRate.get(key) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 6) return false;
  hits.push(now);
  otpRate.set(key, hits);
  return true;
}

export function webApi() {
  const r = Router();

  r.get("/health", (_req, res) => {
    const d = store.data;
    res.json({
      ok: true,
      mode: usingSimulator ? "simulator" : "live-applink",
      ussdCode: config.ussdCode,
      stats: {
        workers: Object.keys(d.workers).length,
        laborBookings: d.laborBookings.length,
        lostFoundReports: d.lostFound.length,
        lostFoundMatches: d.lostFoundMatches.length,
        machinery: d.machinery.length,
        machineryBookings: d.machineryBookings.length,
        proSubscribers: Object.values(d.subscriptions).filter((s) => String(s.status).startsWith("REGISTERED")).length,
      },
    });
  });

  /* ── Feature 1: Labor Directory ── */
  r.get("/labor", (req, res) => {
    const list = Labor.findWorkers({
      skill: req.query.skill || undefined,
      area: req.query.area || undefined,
      onlyAvailable: req.query.all !== "1",
    }).map((w) => ({
      id: w.tel,
      name: w.name,
      skill: w.skill,
      area: w.area,
      rate: w.rate,
      available: w.available,
      verified: w.verified,
      bookings: w.bookings,
      phoneMasked: applink.maskAddress(w.tel),
    }));
    res.json({ skills: Labor.SKILLS, areas: Labor.AREAS, workers: list });
  });

  r.post("/labor/book", async (req, res) => {
    try {
      const { customerMsisdn, workerId } = req.body || {};
      if (!applink.isValidBdMobile(customerMsisdn)) return res.status(400).json({ error: "Enter valid mobile number (01XXXXXXXXX)." });
      const out = await Labor.bookWorker(applink.toTelAddress(customerMsisdn), workerId);
      res.json({ bookingId: out.booking.id, workerName: out.worker.name });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ── Feature 2: Lost & Found ── */
  r.get("/lostfound", (_req, res) => {
    res.json({ itemTypes: LF.ITEM_TYPES, areas: Labor.AREAS, ...LF.listLostFound() });
  });

  r.post("/lostfound", async (req, res) => {
    try {
      const { kind, itemType, last4, area, msisdn } = req.body || {};
      if (!["lost", "found"].includes(kind)) return res.status(400).json({ error: "kind must be lost or found" });
      if (!applink.isValidBdMobile(msisdn)) return res.status(400).json({ error: "Valid mobile number required." });
      const out = await LF.reportLostOrFound({ kind, itemType, last4, area, tel: applink.toTelAddress(msisdn) });
      res.json({ entryId: out.entry.id, matched: Boolean(out.match), matchId: out.match?.id || null });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ── Feature 3: Agri Price, Weather & Machinery ── */
  r.get("/agri", (req, res) => {
    res.json({
      areas: Agri.AGRI_AREAS,
      machineTypes: Agri.MACHINE_TYPES,
      market: Agri.MARKET_DATA,
      machinery: Agri.findMachinery({
        type: req.query.type || undefined,
        area: req.query.area || undefined,
      }).map((m) => ({
        id: m.id,
        ownerName: m.ownerName,
        type: m.type,
        area: m.area,
        ratePerHour: m.ratePerHour,
        bookings: m.bookings,
      })),
    });
  });

  r.post("/agri/book", async (req, res) => {
    try {
      const { farmerMsisdn, machineId } = req.body || {};
      if (!applink.isValidBdMobile(farmerMsisdn)) return res.status(400).json({ error: "Valid mobile number required." });
      const out = await Agri.bookMachinery(applink.toTelAddress(farmerMsisdn), machineId);
      res.json({ bookingId: out.booking.id, type: out.machine.type, ownerName: out.machine.ownerName });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /* ── Subscription (OTP) & CaaS Store ── */
  r.get("/products", (_req, res) => {
    res.json({
      subscription: { price: config.subscriptionPrice, frequency: config.subscriptionFrequency, currency: applink.CURRENCY_CODE },
      packs: Object.values(Pay.PRODUCTS),
    });
  });

  r.post("/otp/start", async (req, res) => {
    try {
      const { msisdn, farmerArea, consent } = req.body || {};
      if (!applink.isValidBdMobile(msisdn)) return res.status(400).json({ error: "Enter valid Banglalink number (01XXXXXXXXX)." });
      if (!consent) return res.status(400).json({ error: "Explicit consent is required." });
      if (!allowOtp(req.ip) || !allowOtp(applink.toTelAddress(msisdn))) return res.status(429).json({ error: "Too many OTP requests." });
      res.json(await Pay.startWebOtp({ msisdn, farmerArea, consentText: `Web OTP GramSheba Pro BDT ${config.subscriptionPrice}/${config.subscriptionFrequency}` }));
    } catch (err) {
      res.status(400).json({ error: err.message, statusCode: err.statusCode });
    }
  });

  r.post("/otp/verify", async (req, res) => {
    try {
      const { sessionToken, otp } = req.body || {};
      if (!sessionToken || !otp) return res.status(400).json({ error: "sessionToken and otp required." });
      res.json(await Pay.verifyWebOtp({ sessionToken, otp: String(otp).trim() }));
    } catch (err) {
      res.status(400).json({ error: err.message, statusCode: err.statusCode });
    }
  });

  r.post("/store/start", async (req, res) => {
    try {
      const { msisdn, productId, consent } = req.body || {};
      if (!applink.isValidBdMobile(msisdn)) return res.status(400).json({ error: "Valid mobile number required." });
      if (!consent) return res.status(400).json({ error: "Explicit consent is required before charging." });
      res.json(await Pay.initiatePurchase({ msisdn, productId }));
    } catch (err) {
      res.status(400).json({ error: err.message, statusCode: err.statusCode });
    }
  });

  r.post("/store/confirm", async (req, res) => {
    try {
      const { externalTrxId, otp } = req.body || {};
      if (!externalTrxId || !otp) return res.status(400).json({ error: "externalTrxId and otp required." });
      res.json(await Pay.confirmPurchase({ externalTrxId, otp: String(otp).trim() }));
    } catch (err) {
      res.status(400).json({ error: err.message, statusCode: err.statusCode });
    }
  });

  r.get("/store/charge/:id", (req, res) => {
    const row = Pay.getCharge(req.params.id);
    if (!row) return res.status(404).json({ error: "Charge not found." });
    res.json(row);
  });

  /* ── Admin Jobs ── */
  r.post("/admin/farmer-alerts", async (req, res) => {
    if (req.headers["x-admin-token"] !== config.adminToken) return res.status(403).json({ error: "Forbidden" });
    res.json(await Agri.sendMorningFarmerAlerts());
  });

  /* ── Simulator bridge (local simulator mode only) ── */
  if (usingSimulator) {
    const simBase = new URL(config.endpoints.smsSend).origin;
    r.all("/sim/*", async (req, res) => {
      try {
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        const target = `${simBase}/sim/${req.params[0]}${qs}`;
        const upstream = await fetch(target, {
          method: req.method,
          headers: { "Content-Type": "application/json" },
          ...(req.method !== "GET" ? { body: JSON.stringify(req.body || {}) } : {}),
        });
        res.status(upstream.status).type("application/json").send(await upstream.text());
      } catch {
        res.status(502).json({ error: "Simulator not running. Start with `npm run dev`." });
      }
    });
  }

  return r;
}
