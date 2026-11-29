/**
 * Outbound SMS helper and Banglish message templates for all 3 GramSheba services.
 */
import { config } from "./config.js";
import { sendSms, displayPhone } from "./applink/client.js";
import { log } from "./log.js";

export async function sms(to, message) {
  try {
    await sendSms(to, message);
    return true;
  } catch (err) {
    log.error("sms.failed", { error: err.message, statusCode: err.statusCode });
    return false;
  }
}

const code = () => config.ussdCode;

export const T = {
  // Feature 1: Labor
  workerRegistered: (w) =>
    `GramSheba Mistri: ${w.name} (${w.skill}, ${w.area}, Tk ${w.rate}/day) nibondhon sofol! Protidin sokale ${code()} ba AVAIL SMS pathiye active thakun.`,
  laborCustomerBooking: (w, bookingId) =>
    `GramSheba Mistri #${bookingId}: ${w.name} (${w.skill}, ${w.area}) Tk ${w.rate}/day. Contact: ${displayPhone(w.tel)}. Call kore somoy thik korun.`,
  laborWorkerLead: (customerTel, w, bookingId) =>
    `GramSheba Notun Kaj #${bookingId}! ${w.area}-e ekjon ${w.skill} khujchhen. Customer: ${displayPhone(customerTel)}. Ekhoni call korun!`,

  // Feature 2: Lost & Found
  lostFoundLogged: (entry) =>
    `GramSheba Harano/Pawa #${entry.id}: Apnar ${entry.kind.toUpperCase()} ${entry.itemType} (shesh 4 digit ${entry.last4}, ${entry.area}) joma hoyechhe. Match holei SMS paben.`,
  lostFoundMatchOwner: (m) =>
    `SHUBHO KHOBOR! GramSheba Match #${m.id}: Apnar harano ${m.itemType} (${m.last4}, ${m.area}) pawa gechhe! Pawa byakti: ${displayPhone(m.foundTel)}. Nirapode jogajog korun.`,
  lostFoundMatchFinder: (m) =>
    `GramSheba Match #${m.id}: Apni je ${m.itemType} (${m.last4}, ${m.area}) peyechhen, tar malik pawa gechhe! Malik: ${displayPhone(m.lostTel)}. Dhonnobad!`,

  // Feature 3: Agri Price, Weather & Machinery
  marketWeather: (area, p) =>
    `GramSheba Krishi (${area}): Chal ${p.rice} Tk/kg, Alu ${p.potato} Tk, Peyaj ${p.onion} Tk, Morich ${p.chili} Tk. Abhawa (3 din): ${p.weather}`,
  machineryListed: (m) =>
    `GramSheba Jontro #${m.id}: ${m.type} (${m.area}, Tk ${m.ratePerHour}/hr) list hoyechhe. Krishok book korlei SMS paben.`,
  machineryBookedFarmer: (m, bookingId) =>
    `GramSheba Jontro Booking #${bookingId}: ${m.type} (${m.area}, Tk ${m.ratePerHour}/hr). Malik ${m.ownerName}: ${displayPhone(m.ownerTel)}.`,
  machineryBookedOwner: (m, farmerTel, bookingId) =>
    `GramSheba Notun Booking #${bookingId}: ${m.area}-e apnar ${m.type} bhara chaichen. Krishok: ${displayPhone(farmerTel)}.`,

  // Shared Subscription & CaaS
  subscribed: () =>
    `GramSheba Pro chalu hoyechhe! Verified Mistri priority + protidin sokale Krishi Bazardor o Abhawa SMS (${config.subscriptionPrice} Tk/${config.subscriptionFrequency}). Bondho: STOP`,
  unsubscribed: () => `GramSheba Pro bondho kora hoyechhe. Free menu chalu thakbe: ${code()}`,
  receipt: (product, amount) => `GramSheba Payment Sofol: ${product} (BDT ${amount}). Dhonnobad!`,
  help: () =>
    `GramSheba SMS: AVAIL/BUSY (mistri), LOST NID 1234 Dhaka, FOUND NID 1234 Dhaka, PRICE Dhaka, SUB, STOP. Dial ${code()}`,
};
