/**
 * Atomic JSON-file store for GramSheba (swappable for Postgres/Redis in production).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";

const FILE = process.env.DB_FILE || "data/gramsheba.json";

const empty = () => ({
  // Feature 1: Hyperlocal Labor Directory
  workers: {},          // tel -> { tel, name, skill, area, rate, available, verified, bookings, createdAt }
  laborBookings: [],    // [{ id, customerTel, workerTel, skill, area, at }]

  // Feature 2: Lost & Found Registry
  lostFound: [],        // [{ id, kind: 'lost'|'found', itemType, last4, area, tel, status, matchedWith, at }]
  lostFoundMatches: [], // [{ id, lostId, foundId, itemType, last4, area, lostTel, foundTel, at }]

  // Feature 3: Farmer Market Price & Agri-Machinery Sharing
  machinery: [],        // [{ id, ownerTel, ownerName, type, area, ratePerHour, available, bookings, at }]
  machineryBookings: [],// [{ id, farmerTel, machineId, ownerTel, type, area, at }]

  // Shared Applink state
  subscriptions: {},
  maskedIds: {},    // tel -> { status, frequency, updatedAt, consent, farmerArea }
  charges: {},          // externalTrxId -> CaaS ledger row
  ussdSessions: {},     // sessionId -> { tel, state, data, updatedAt }
  seen: {},             // callback dedupe keys
});

let db = empty();
if (existsSync(FILE)) {
  try {
    db = { ...empty(), ...JSON.parse(readFileSync(FILE, "utf8")) };
  } catch {
    db = empty();
  }
}

let timer = null;
function persist() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    mkdirSync(dirname(FILE), { recursive: true });
    const tmp = `${FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(db));
    renameSync(tmp, FILE);
  }, 150);
}

export const store = {
  get data() { return db; },
  save: persist,
  firstTime(key) {
    if (db.seen[key]) return false;
    db.seen[key] = Date.now();
    const keys = Object.keys(db.seen);
    if (keys.length > 20000) for (const k of keys.slice(0, 5000)) delete db.seen[k];
    persist();
    return true;
  },
};

export function clean(text, max = 30) {
  return String(text ?? "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[^\p{L}\p{N} .'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
