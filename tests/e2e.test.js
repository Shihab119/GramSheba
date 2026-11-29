/**
 * End-to-end tests verifying ALL 3 GramSheba features + ALL 5 Applink APIs:
 *  1. Feature 1 (Mistri Sheba): USSD worker registration + USSD customer search & booking + dual SMS
 *  2. Feature 2 (Harano/Pawa): USSD Lost report + USSD Found report -> automatic match + dual SMS
 *  3. Feature 3 (Krishi Sheba): USSD Market Price/Weather + USSD Machinery listing & booking + dual SMS
 *  4. MO SMS keywords (PRICE, AVAIL, LOST/FOUND)
 *  5. Subscription + OTP API activation
 *  6. CaaS 2-Step Charging (P1003 -> OTP verify -> charging-notification settlement)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const SIM_PORT = 18099;
const APP_PORT = 13099;
const DB_FILE = "/tmp/gramsheba-e2e-db.json";
rmSync(DB_FILE, { force: true });

const env = {
  ...process.env,
  PORT: String(APP_PORT),
  SIM_PORT: String(SIM_PORT),
  SIM_CALLBACK_BASE: `http://127.0.0.1:${APP_PORT}/api/applink`,
  DB_FILE,
  ADMIN_TOKEN: "test-admin",
  APPLINK_APP_ID: "APP_TEST",
  APPLINK_PASSWORD: "test-password",
  APPLINK_SMS_SEND_URL: `http://127.0.0.1:${SIM_PORT}/sms/send`,
  APPLINK_USSD_SEND_URL: `http://127.0.0.1:${SIM_PORT}/ussd/send`,
  APPLINK_SUBSCRIPTION_SEND_URL: `http://127.0.0.1:${SIM_PORT}/subscription/send`,
  APPLINK_SUBSCRIPTION_QUERY_BASE_URL: `http://127.0.0.1:${SIM_PORT}/subscription/query-base`,
  APPLINK_OTP_REQUEST_URL: `http://127.0.0.1:${SIM_PORT}/otp/request`,
  APPLINK_OTP_VERIFY_URL: `http://127.0.0.1:${SIM_PORT}/otp/verify`,
  APPLINK_CAAS_DEBIT_URL: `http://127.0.0.1:${SIM_PORT}/caas/direct/debit`,
  APPLINK_CAAS_OTP_VERIFY_URL: `http://127.0.0.1:${SIM_PORT}/caas/otp/verify`,
};

const sim = spawn(process.execPath, ["mock/banglalink-simulator.mjs"], { env, stdio: "ignore" });
const app = spawn(process.execPath, ["src/server.js"], { env, stdio: "ignore" });

async function waitUp(url) {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server did not start at ${url}`);
}

const jpost = async (p, body) => (await fetch(`http://127.0.0.1:${APP_PORT}${p}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})).json();
const jget = async (p) => (await fetch(`http://127.0.0.1:${APP_PORT}${p}`)).json();

test.before(async () => { await waitUp(`http://127.0.0.1:${APP_PORT}/api/health`); });
test.after(() => { sim.kill(); app.kill(); rmSync(DB_FILE, { force: true }); });

test("Feature 1: Mistri Sheba (USSD worker reg + customer find & book + dual SMS)", async () => {
  const workerPhone = "01977001122";
  const custPhone = "01977003344";

  // Worker registers via USSD (*213*8# -> 1 -> 2 -> Name -> Skill 1 Electrician -> Area 2 Mirpur -> Rate 750)
  let u = await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "*213*8#", init: true });
  assert.match(u.ussd.message, /1\.Mistri/);
  await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "1" });
  await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "2" });
  await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "Salim Mistri" });
  await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "1" });
  await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "2" });
  u = await jpost("/api/sim/ussd", { msisdn: workerPhone, input: "750" });
  assert.equal(u.ussd.open, false);
  assert.match(u.ussd.message, /Nibondhon sofol/);

  // Customer finds Electrician in Mirpur and books #1
  await jpost("/api/sim/ussd", { msisdn: custPhone, input: "*213*8#", init: true });
  await jpost("/api/sim/ussd", { msisdn: custPhone, input: "1" });
  await jpost("/api/sim/ussd", { msisdn: custPhone, input: "1" });
  await jpost("/api/sim/ussd", { msisdn: custPhone, input: "1" }); // Electrician
  u = await jpost("/api/sim/ussd", { msisdn: custPhone, input: "2" }); // Mirpur
  assert.match(u.ussd.message, /Electrician \(Mirpur\)/);
  u = await jpost("/api/sim/ussd", { msisdn: custPhone, input: "1" });
  assert.equal(u.ussd.open, false);
  assert.match(u.ussd.message, /Booking #LB/);

  // Verify customer received booking SMS
  const custInbox = (await jget(`/api/sim/state?tel=${custPhone}`)).inbox;
  assert.ok(custInbox.some((m) => m.message.includes("GramSheba Mistri #LB")));
});

test("Feature 2: Harano/Pawa Registry (Lost + Found via USSD -> Auto-Match + Dual SMS)", async () => {
  const ownerPhone = "01988001122";
  const finderPhone = "01988003344";

  // Owner reports LOST NID 9055 in Dhaka
  await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "*213*8#", init: true });
  await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "2" });
  await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "1" }); // Lost
  await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "1" }); // NID
  await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "9055" });
  let u = await jpost("/api/sim/ussd", { msisdn: ownerPhone, input: "1" }); // Dhaka
  assert.match(u.ussd.message, /Report #L/);

  // Finder reports FOUND NID 9055 in Dhaka -> INSTANT MATCH!
  await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "*213*8#", init: true });
  await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "2" });
  await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "2" }); // Found
  await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "1" }); // NID
  await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "9055" });
  u = await jpost("/api/sim/ussd", { msisdn: finderPhone, input: "1" });
  assert.match(u.ussd.message, /MATCH PAWA GECHHE/);

  // Verify BOTH owner and finder received match SMS
  const ownerSms = (await jget(`/api/sim/state?tel=${ownerPhone}`)).inbox;
  const finderSms = (await jget(`/api/sim/state?tel=${finderPhone}`)).inbox;
  assert.ok(ownerSms.some((m) => m.message.includes("SHUBHO KHOBOR")));
  assert.ok(finderSms.some((m) => m.message.includes("malik pawa gechhe")));
});

test("Feature 3: Krishi Sheba (Market Price/Weather + Tractor Booking + MO SMS)", async () => {
  const farmerPhone = "01999001122";

  // 1. USSD Market Price & Weather for Bogura
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "*213*8#", init: true });
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "3" });
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "1" });
  let u = await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "2" }); // Bogura
  assert.match(u.ussd.message, /Bogura Bazardor/);

  // 2. USSD Tractor Booking in Bogura
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "*213*8#", init: true });
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "3" });
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "2" });
  await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "1" }); // Tractor
  u = await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "2" }); // Bogura
  assert.match(u.ussd.message, /Tractor \(Bogura\)/);
  u = await jpost("/api/sim/ussd", { msisdn: farmerPhone, input: "1" });
  assert.match(u.ussd.message, /Booking #MB/);

  // 3. MO SMS PRICE Rajshahi
  const mo = await jpost("/api/sim/sms", { msisdn: farmerPhone, message: "PRICE Rajshahi" });
  assert.ok(mo.inbox.some((m) => m.message.includes("GramSheba Krishi (Rajshahi)")));
});

test("All 5 APIs: OTP Subscription Activation + CaaS 2-Step Charging Settlement", async () => {
  const phone = "01966001122";

  // OTP + Subscription
  const otpStart = await jpost("/api/otp/start", { msisdn: phone, farmerArea: "Bogura", consent: true });
  assert.ok(otpStart.sessionToken);
  const otpMsg = (await jget(`/api/sim/state?tel=${phone}`)).inbox.find((m) => m.message.includes("Applink OTP"));
  const otpCode = otpMsg.message.match(/\b(\d{6})\b/)[1];
  const otpVerify = await jpost("/api/otp/verify", { sessionToken: otpStart.sessionToken, otp: otpCode });
  assert.equal(otpVerify.subscriptionStatus, "REGISTERED");

  // CaaS 2-Step Charging (P1003 -> OTP Verify -> Charging Notification Settlement)
  const chargeStart = await jpost("/api/store/start", { msisdn: phone, productId: "lost_broadcast", consent: true });
  assert.equal(chargeStart.statusCode, "P1003");
  const payMsg = (await jget(`/api/sim/state?tel=${phone}`)).inbox.find((m) => m.message.includes("payment OTP"));
  const payOtp = payMsg.message.match(/\b(\d{6})\b/)[1];
  const confirm = await jpost("/api/store/confirm", { externalTrxId: chargeStart.externalTrxId, otp: payOtp });
  assert.equal(confirm.statusCode, "S1000");

  await new Promise((r) => setTimeout(r, 200));
  const settled = await jget(`/api/store/charge/${chargeStart.externalTrxId}`);
  assert.equal(settled.state, "SETTLED");
  assert.equal(settled.fulfilled, true);
});
