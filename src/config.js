/**
 * Single configuration module — validates env at startup and fails loudly.
 */
import { existsSync } from "node:fs";

if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(".env");
}

function required(name) {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`[config] Missing required env ${name}. Copy .env.example to .env.`);
  return v.trim();
}

function endpoint(name) {
  const v = process.env[name];
  return v && v.trim() ? v.trim().replace(/\/+$/, "") : undefined;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/+$/, ""),
  adminToken: required("ADMIN_TOKEN"),
  ussdCode: process.env.USSD_CODE || "*213*8#",
  subscriptionPrice: process.env.SUBSCRIPTION_PRICE || "2.00",
  subscriptionFrequency: process.env.SUBSCRIPTION_FREQUENCY || "daily",
  applicationId: required("APPLINK_APP_ID"),
  password: required("APPLINK_PASSWORD"),
  endpoints: {
    smsSend: endpoint("APPLINK_SMS_SEND_URL"),
    ussdSend: endpoint("APPLINK_USSD_SEND_URL"),
    subscriptionSend: endpoint("APPLINK_SUBSCRIPTION_SEND_URL"),
    subscriptionQueryBase: endpoint("APPLINK_SUBSCRIPTION_QUERY_BASE_URL"),
    otpRequest: endpoint("APPLINK_OTP_REQUEST_URL"),
    otpVerify: endpoint("APPLINK_OTP_VERIFY_URL"),
    caasOtpGeneration: endpoint("APPLINK_CAAS_DEBIT_URL"),
    caasOtpVerify: endpoint("APPLINK_CAAS_OTP_VERIFY_URL"),
  },
};

if (Boolean(config.endpoints.caasOtpGeneration) !== Boolean(config.endpoints.caasOtpVerify)) {
  throw new Error("[config] Set both APPLINK_CAAS_DEBIT_URL and APPLINK_CAAS_OTP_VERIFY_URL, or neither.");
}

export const usingSimulator = Object.values(config.endpoints).some(
  (u) => u && /^http:\/\/(127\.0\.0\.1|localhost)/.test(u)
);

export function requireEndpoint(key) {
  const url = config.endpoints[key];
  if (!url) throw new Error(`[applink] ${key} is not provisioned (env var unset).`);
  return url;
}
