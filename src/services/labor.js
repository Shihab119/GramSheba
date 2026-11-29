/**
 * Feature 1: Hyperlocal Labor USSD Directory (Electrician, Plumber, Mason, AC Tech).
 */
import { randomBytes } from "node:crypto";
import { store, clean } from "../store.js";
import { sms, T } from "../notify.js";

export const SKILLS = ["Electrician", "Plumber", "Mason", "AC Tech"];
export const AREAS = ["Dhaka", "Mirpur", "Uttara", "Savar", "Chattogram", "Rajshahi", "Sylhet", "Bogura"];

export function isSubscribed(tel) {
  return String(store.data.subscriptions[tel]?.status || "").toUpperCase().startsWith("REGISTERED");
}

export function registerWorker(tel, { name, skill, area, rate }) {
  const w = {
    tel,
    name: clean(name, 22) || "Mistri",
    skill: SKILLS.includes(skill) ? skill : SKILLS[0],
    area: clean(area, 20) || "Dhaka",
    rate: Math.max(200, Math.min(5000, Number.parseInt(String(rate || "600"), 10) || 600)),
    available: true,
    verified: isSubscribed(tel),
    bookings: store.data.workers[tel]?.bookings || 0,
    createdAt: store.data.workers[tel]?.createdAt || new Date().toISOString(),
  };
  store.data.workers[tel] = w;
  store.save();
  return w;
}

export function setAvailability(tel, available) {
  const w = store.data.workers[tel];
  if (!w) return null;
  w.available = Boolean(available);
  w.verified = isSubscribed(tel) || w.verified;
  store.save();
  return w;
}

export function findWorkers({ skill, area, onlyAvailable = true } = {}) {
  return Object.values(store.data.workers)
    .filter((w) => {
      if (onlyAvailable && !w.available) return false;
      if (skill && w.skill.toLowerCase() !== skill.toLowerCase()) return false;
      if (area && w.area.toLowerCase() !== area.toLowerCase()) return false;
      return true;
    })
    .sort((a, b) => Number(b.verified || isSubscribed(b.tel)) - Number(a.verified || isSubscribed(a.tel)) || b.bookings - a.bookings);
}

export async function bookWorker(customerTel, workerTel) {
  const w = store.data.workers[workerTel];
  if (!w) throw new Error("Worker not found");
  const id = "LB" + randomBytes(2).toString("hex").toUpperCase();
  const booking = { id, customerTel, workerTel, skill: w.skill, area: w.area, at: new Date().toISOString() };
  w.bookings += 1;
  store.data.laborBookings.unshift(booking);
  if (store.data.laborBookings.length > 5000) store.data.laborBookings.length = 5000;
  store.save();

  await sms(customerTel, T.laborCustomerBooking(w, id));
  await sms(workerTel, T.laborWorkerLead(customerTel, w, id));
  return { booking, worker: w };
}
