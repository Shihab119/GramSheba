/**
 * Feature 3: Farmer Market Price, 3-Day Weather Forecast & Agri-Machinery Sharing.
 */
import { randomBytes } from "node:crypto";
import { store, clean } from "../store.js";
import { sms, T } from "../notify.js";

export const MACHINE_TYPES = ["Tractor", "Harvester", "Irrigation Pump"];

export const MARKET_DATA = {
  Dhaka:      { rice: 66, potato: 48, onion: 82, chili: 140, weather: "Porishkar, 29C. Agami 2 din brishti nei." },
  Bogura:     { rice: 60, potato: 40, onion: 74, chili: 120, weather: "Halka megh, 27C. Porshu halka brishtir somvabona." },
  Rajshahi:   { rice: 61, potato: 42, onion: 72, chili: 125, weather: "Rodrojjol, 30C. Foshole sech deyar upojukto." },
  Sylhet:     { rice: 64, potato: 46, onion: 80, chili: 135, weather: "Brishtir somvabona 60%, 26C. Dhan dhaka rakhun." },
  Chattogram: { rice: 65, potato: 47, onion: 78, chili: 130, weather: "Meghla akash, 28C. Kal dupure halka brishti." },
  Rangpur:    { rice: 59, potato: 38, onion: 70, chili: 115, weather: "Kuyasha o thanda, 25C. Alur jomite jotno nin." },
};

export const AGRI_AREAS = Object.keys(MARKET_DATA);

export function getMarketWeather(area) {
  const key = AGRI_AREAS.find((a) => a.toLowerCase() === String(area || "").toLowerCase()) || "Dhaka";
  return { area: key, ...MARKET_DATA[key] };
}

export async function listMachinery(ownerTel, { ownerName, type, area, ratePerHour }) {
  const m = {
    id: "AG" + randomBytes(2).toString("hex").toUpperCase(),
    ownerTel,
    ownerName: clean(ownerName, 20) || "Malik",
    type: MACHINE_TYPES.includes(type) ? type : MACHINE_TYPES[0],
    area: clean(area, 20) || "Bogura",
    ratePerHour: Math.max(200, Math.min(5000, Number.parseInt(String(ratePerHour || "800"), 10) || 800)),
    available: true,
    bookings: 0,
    at: new Date().toISOString(),
  };
  store.data.machinery.unshift(m);
  store.save();
  await sms(ownerTel, T.machineryListed(m));
  return m;
}

export function findMachinery({ type, area } = {}) {
  return store.data.machinery.filter((m) => {
    if (!m.available) return false;
    if (type && m.type.toLowerCase() !== type.toLowerCase()) return false;
    if (area && m.area.toLowerCase() !== area.toLowerCase()) return false;
    return true;
  });
}

export async function bookMachinery(farmerTel, machineId) {
  const m = store.data.machinery.find((x) => x.id === machineId);
  if (!m) throw new Error("Machinery not found");
  const id = "MB" + randomBytes(2).toString("hex").toUpperCase();
  const booking = { id, farmerTel, machineId: m.id, ownerTel: m.ownerTel, type: m.type, area: m.area, at: new Date().toISOString() };
  m.bookings += 1;
  store.data.machineryBookings.unshift(booking);
  store.save();

  await sms(farmerTel, T.machineryBookedFarmer(m, id));
  await sms(m.ownerTel, T.machineryBookedOwner(m, farmerTel, id));
  return { booking, machine: m };
}

export async function sendMorningFarmerAlerts() {
  let sent = 0;
  for (const [tel, sub] of Object.entries(store.data.subscriptions)) {
    if (!String(sub.status || "").startsWith("REGISTERED")) continue;
    const area = sub.farmerArea || "Bogura";
    const data = getMarketWeather(area);
    if (await sms(tel, T.marketWeather(area, data))) sent += 1;
  }
  return { sent };
}
