/**
 * Feature 2: Lost & Found USSD Registry (NID, Certificate, Wallet).
 * Matches Lost & Found reports automatically on (itemType + last4) and
 * immediately sends SMS alerts to BOTH parties.
 */
import { randomBytes } from "node:crypto";
import { store, clean } from "../store.js";
import { sms, T } from "../notify.js";

export const ITEM_TYPES = ["NID", "Certificate", "Wallet"];

export function normalizeLast4(val) {
  const d = String(val ?? "").replace(/\D/g, "");
  return d.length === 4 ? d : null;
}

export async function reportLostOrFound({ kind, itemType, last4, area, tel }) {
  const digits = normalizeLast4(last4);
  if (!digits) throw new Error("Please enter exactly 4 digits.");
  const type = ITEM_TYPES.find((t) => t.toLowerCase() === String(itemType || "").toLowerCase()) || "NID";
  const cleanArea = clean(area, 20) || "Dhaka";

  const entry = {
    id: (kind === "lost" ? "L" : "F") + randomBytes(2).toString("hex").toUpperCase(),
    kind, // 'lost' | 'found'
    itemType: type,
    last4: digits,
    area: cleanArea,
    tel,
    status: "OPEN",
    matchedWith: null,
    at: new Date().toISOString(),
  };

  store.data.lostFound.unshift(entry);
  if (store.data.lostFound.length > 5000) store.data.lostFound.length = 5000;

  // Look for an open opposite-kind match on (itemType + last4)
  const opposite = kind === "lost" ? "found" : "lost";
  const partner = store.data.lostFound.find(
    (x) =>
      x.kind === opposite &&
      x.status === "OPEN" &&
      x.itemType === entry.itemType &&
      x.last4 === entry.last4 &&
      x.tel !== entry.tel
  );

  let match = null;
  if (partner) {
    entry.status = "MATCHED";
    partner.status = "MATCHED";
    entry.matchedWith = partner.id;
    partner.matchedWith = entry.id;

    const lost = kind === "lost" ? entry : partner;
    const found = kind === "found" ? entry : partner;

    match = {
      id: "M" + randomBytes(2).toString("hex").toUpperCase(),
      lostId: lost.id,
      foundId: found.id,
      itemType: entry.itemType,
      last4: entry.last4,
      area: found.area || lost.area,
      lostTel: lost.tel,
      foundTel: found.tel,
      at: new Date().toISOString(),
    };
    store.data.lostFoundMatches.unshift(match);
    store.save();

    await sms(match.lostTel, T.lostFoundMatchOwner(match));
    await sms(match.foundTel, T.lostFoundMatchFinder(match));
  } else {
    store.save();
    await sms(tel, T.lostFoundLogged(entry));
  }

  return { entry, match };
}

export function listLostFound(limit = 30) {
  return {
    entries: store.data.lostFound.slice(0, limit).map((e) => ({
      id: e.id,
      kind: e.kind,
      itemType: e.itemType,
      last4: e.last4,
      area: e.area,
      status: e.status,
      at: e.at,
    })),
    matches: store.data.lostFoundMatches.slice(0, 20).map((m) => ({
      id: m.id,
      itemType: m.itemType,
      last4: m.last4,
      area: m.area,
      at: m.at,
    })),
  };
}
