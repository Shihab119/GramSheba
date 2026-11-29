/**
 * Inbound MO SMS keyword router covering all 3 GramSheba services:
 *   AVAIL / BUSY               -> Labor worker daily status
 *   LOST NID 4821 Mirpur       -> Lost & Found report (+ auto-match)
 *   FOUND NID 4821 Mirpur      -> Lost & Found report (+ auto-match)
 *   PRICE Bogura / WEATHER ... -> Farmer market price & 3-day forecast
 *   SUB / STOP / HELP          -> Subscription management
 */
import { config } from "./config.js";
import * as applink from "./applink/client.js";
import * as Labor from "./services/labor.js";
import * as LF from "./services/lostfound.js";
import * as Agri from "./services/agri.js";
import * as Pay from "./payments.js";
import { sms, T } from "./notify.js";

export async function handleMoSms({ tel, message }) {
  const raw = String(message ?? "").trim();
  const parts = raw.split(/\s+/);
  const cmd = (parts[0] || "").toUpperCase();

  switch (cmd) {
    case "AVAIL":
    case "BUSY": {
      const w = Labor.setAvailability(tel, cmd === "AVAIL");
      if (!w) await sms(tel, `Age ${config.ussdCode} dial kore Mistri nibondhon korun.`);
      else await sms(tel, `GramSheba Mistri: ${w.name}, apnar status ekhon ${w.available ? "AVAILABLE" : "BUSY"}.`);
      return;
    }

    case "LOST":
    case "FOUND": {
      // Format: LOST NID 4821 Mirpur
      const [, itemType = "NID", last4 = "", ...areaParts] = parts;
      if (!LF.normalizeLast4(last4)) {
        await sms(tel, `Thik format: ${cmd} NID 4821 Dhaka (shesh 4 digit din).`);
        return;
      }
      await LF.reportLostOrFound({
        kind: cmd.toLowerCase(),
        itemType,
        last4,
        area: areaParts.join(" ") || "Dhaka",
        tel,
      });
      return;
    }

    case "PRICE":
    case "WEATHER":
    case "KRISHI": {
      const area = parts[1] || "Dhaka";
      const data = Agri.getMarketWeather(area);
      await sms(tel, T.marketWeather(data.area, data));
      return;
    }

    case "SUB":
    case "PRO":
    case "START": {
      Pay.recordConsent(tel, "sms", `SMS "${raw}" GramSheba Pro BDT ${config.subscriptionPrice}/${config.subscriptionFrequency}`);
      await applink.register(tel);
      await sms(tel, `GramSheba Pro onurodh pathano hoyechhe (${config.subscriptionPrice} Tk/${config.subscriptionFrequency}).`);
      return;
    }

    case "STOP":
    case "UNSUB": {
      await applink.unregister(tel);
      Pay.mirrorSubscription(tel, "UNREGISTERED");
      await sms(tel, T.unsubscribed());
      return;
    }

    default:
      await sms(tel, T.help());
  }
}
