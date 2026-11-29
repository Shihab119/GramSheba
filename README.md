# GramSheba (গ্রামসেবা) — 3-in-1 Feature-Phone USSD Super-App

Built for **AppQuest 2.0** (Applink × hSenid Mobile × Banglalink).

**One USSD dial (`*213*8#`), zero internet, works on every button phone in Bangladesh**, unifying **3 high-impact rural & semi-urban services** using **all 5 Applink APIs**:

1. **Mistri Sheba (Hyperlocal Labor Directory):** Electricians, plumbers, masons, and AC techs register & mark daily availability via USSD/SMS (`AVAIL`/`BUSY`); customers dial to find & book nearby workers with instant dual SMS dispatch.
2. **Harano/Pawa Registry (Lost & Found USSD):** Report lost or found NIDs, certificates, or wallets by last 4 digits + area via USSD or SMS (`LOST`/`FOUND`); automatic matching immediately sends SMS alerts to **both** owner and finder.
3. **Krishi Sheba (Farmer Price, 3-Day Weather & Agri-Machinery Sharing):** Check district-wise crop prices & 3-day rain forecast via USSD/SMS (`PRICE Bogura`), and rent or list Tractors, Harvesters, and Irrigation Pumps with instant dual SMS booking confirmation.

---

## All 5 Applink APIs Integrated

| Applink API | Usage in GramSheba |
|---|---|
| **USSD API** | Single-dial `*213*8#` menu covering all 3 services + Subscription opt-in/out |
| **SMS API (MT & MO)** | Worker/customer booking SMS, automatic Lost & Found dual match alerts, farmer price/weather SMS, machinery booking SMS, and MO keywords (`AVAIL`, `BUSY`, `LOST`, `FOUND`, `PRICE`, `WEATHER`, `SUB`, `STOP`) |
| **Subscription API** | **GramSheba Pro (BDT 2/day):** Verified Mistri top listing + daily morning Farmer Price & Rain Alert SMS, mirrored from `/api/applink/subscription/notify` |
| **OTP API** | Web portal subscription activation (`/otp/request` + `/otp/verify`) with server-side `referenceNo` & rate limiting |
| **Charging (CaaS) API** | Two-step OTP micro-payments (`P1003` → `/caas/otp/verify` → `/api/applink/caas/charging-notification` settlement) for Express Verified Mistri Lead (BDT 5), Priority Lost & Found Alert (BDT 10), and Agri-Machinery Priority Booking (BDT 15) |

---

## Quick Start (Alternative Simulator Mode — No API Approval Needed)

Requires **Node.js 20+**.

```bash
npm install
npm run dev
```

Open **http://localhost:3000** — use the **One-Dial Phone Simulator** tab to dial `*213*8#`, test all 3 features, and watch all 5 Applink APIs live in the **Applink API Inspector**.

Run automated end-to-end tests (tests all 3 features + all 5 APIs):
```bash
npm test
```

---

## Switching to Live Applink Production (After Approval)

No code changes required—edit `.env`:
1. Put your approved `APPLINK_APP_ID` and `APPLINK_PASSWORD`.
2. Comment out `http://127.0.0.1:8089/...` and uncomment `https://api.applink.com.bd/...`.
3. Register the 5 callback URLs in the Applink portal (`/api/applink/ussd/receive`, `/sms/receive`, `/sms/report`, `/subscription/notify`, `/caas/charging-notification`) and run `npm start`.
