/**
 * GramSheba (গ্রামসেবা) server entry point.
 */
import express from "express";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config, usingSimulator } from "./config.js";
import { applinkCallbacks } from "./applink/callbacks.js";
import { webApi } from "./web/api.js";
import { store } from "./store.js";
import * as Labor from "./services/labor.js";
import * as Pay from "./payments.js";
import { log } from "./log.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function seedIfEmpty() {
  if (Object.keys(store.data.workers).length > 0) return;

  // Feature 1 seed: Verified & available local workers
  const workers = [
    ["tel:8801911000101", "Kamal Uddin", "Electrician", "Mirpur", 700, true],
    ["tel:8801911000102", "Jamal Mia", "Electrician", "Dhaka", 650, true],
    ["tel:8801911000103", "Rashedul Islam", "Plumber", "Mirpur", 600, true],
    ["tel:8801911000104", "Sohel Rana", "Plumber", "Uttara", 750, false],
    ["tel:8801911000105", "Babul Hossain", "Mason", "Savar", 800, true],
    ["tel:8801911000106", "Nizam Uddin", "AC Tech", "Dhaka", 1000, true],
    ["tel:8801911000107", "Mizanur Rahman", "Electrician", "Chattogram", 650, false],
  ];
  for (const [tel, name, skill, area, rate, pro] of workers) {
    if (pro) Pay.mirrorSubscription(tel, "REGISTERED", "daily");
    Labor.registerWorker(tel, { name, skill, area, rate });
  }

  // Feature 2 seed: Open Lost & Found items (test instant match by reporting FOUND NID 4821!)
  store.data.lostFound.push(
    { id: "L10A1", kind: "lost", itemType: "NID", last4: "4821", area: "Mirpur", tel: "tel:8801922000201", status: "OPEN", matchedWith: null, at: new Date().toISOString() },
    { id: "F20B2", kind: "found", itemType: "Wallet", last4: "7390", area: "Dhaka", tel: "tel:8801922000202", status: "OPEN", matchedWith: null, at: new Date().toISOString() }
  );

  // Feature 3 seed: Agri-machinery available for rent
  store.data.machinery.push(
    { id: "AG101", ownerTel: "tel:8801933000301", ownerName: "Abul Kalam", type: "Tractor", area: "Bogura", ratePerHour: 900, available: true, bookings: 4, at: new Date().toISOString() },
    { id: "AG102", ownerTel: "tel:8801933000302", ownerName: "Motaleb Mia", type: "Harvester", area: "Rajshahi", ratePerHour: 1500, available: true, bookings: 2, at: new Date().toISOString() },
    { id: "AG103", ownerTel: "tel:8801933000303", ownerName: "Rafiqul Islam", type: "Irrigation Pump", area: "Rangpur", ratePerHour: 350, available: true, bookings: 6, at: new Date().toISOString() },
    { id: "AG104", ownerTel: "tel:8801933000304", ownerName: "Shafiqul Haque", type: "Tractor", area: "Dhaka", ratePerHour: 950, available: true, bookings: 1, at: new Date().toISOString() }
  );

  store.save();
  log.info("seed.gramsheba", { workers: workers.length, lostFound: 2, machinery: 4 });
}

export function createApp() {
  seedIfEmpty();
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use("/api/applink", applinkCallbacks());
  app.use("/api", webApi());
  app.use(express.static(join(__dirname, "..", "public")));
  app.use((err, _req, res, _next) => {
    log.error("http.error", { error: err.message });
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const app = createApp();
  app.listen(config.port, () => {
    log.info("server.started", { port: config.port, mode: usingSimulator ? "simulator" : "live-applink", url: `http://localhost:${config.port}` });
  });
}
