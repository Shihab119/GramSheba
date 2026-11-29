/**
 * GramSheba (গ্রামসেবা) — Single-Dial USSD Super-App (*213*8#).
 *
 * Combines 3 complete services behind one clean USSD menu:
 *   1. Mistri Sheba   (Hyperlocal Labor Directory: find/book & register/avail)
 *   2. Harano/Pawa    (Lost & Found USSD Registry: NID/Certificate/Wallet + auto-match)
 *   3. Krishi Sheba   (Market Price & 3-Day Weather + Tractor/Pump Sharing)
 *   4. GramSheba Pro  (Subscription API: Verified Mistri + Daily Farmer Alert)
 */
import { config } from "./config.js";
import { store } from "./store.js";
import { register, unregister, displayPhone } from "./applink/client.js";
import * as Labor from "./services/labor.js";
import * as LF from "./services/lostfound.js";
import * as Agri from "./services/agri.js";
import * as Pay from "./payments.js";
import { sms, T } from "./notify.js";
import { log } from "./log.js";

const SESSION_TTL_MS = 10 * 60 * 1000;
const cont = (message) => ({ message, end: false });
const fin = (message) => ({ message, end: true });

const MAIN_MENU = (tel) =>
  `GramSheba ${Pay.isSubscribed(tel) ? "[PRO]" : ""}\n` +
  `1.Mistri Khujun/Nibondhon\n` +
  `2.Harano/Pawa (NID/Paper)\n` +
  `3.Krishi (Dam,Abhawa,Jontro)\n` +
  `4.GramSheba Pro (${config.subscriptionPrice}Tk/day)\n` +
  `0.Exit`;

function cleanupSessions() {
  const now = Date.now();
  for (const [id, s] of Object.entries(store.data.ussdSessions)) {
    if (now - s.updatedAt > SESSION_TTL_MS) delete store.data.ussdSessions[id];
  }
}

export async function handleUssd({ sessionId, tel, input, operation }) {
  cleanupSessions();
  const text = String(input ?? "").trim();
  let s = store.data.ussdSessions[sessionId];
  if (operation === "mo-init" || !s) {
    s = { tel, state: "MAIN", data: {}, updatedAt: Date.now() };
    store.data.ussdSessions[sessionId] = s;
    store.save();
    return cont(MAIN_MENU(tel));
  }
  s.updatedAt = Date.now();
  const screen = await step(s, text);
  if (screen.end) delete store.data.ussdSessions[sessionId];
  store.save();
  return screen;
}

async function step(s, text) {
  const tel = s.tel;

  switch (s.state) {
    /* ═══════════════ MAIN MENU ═══════════════ */
    case "MAIN": {
      if (text === "1") {
        s.state = "L_MENU";
        return cont("Mistri Sheba:\n1.Mistri Khujun\n2.Mistri Hishebe Nibondhon\n3.Ajke Available Din\n4.Busy/Off Din\n0.Back");
      }
      if (text === "2") {
        s.state = "LF_MENU";
        return cont("Harano/Pawa Registry:\n1.Harano Report (Lost)\n2.Pawa Report (Found)\n0.Back");
      }
      if (text === "3") {
        s.state = "A_MENU";
        return cont("Krishi Sheba:\n1.Ajker Bazardor & Abhawa\n2.Tractor/Pump Bhara Nin\n3.Nijer Jontro Bhara Din\n0.Back");
      }
      if (text === "4") {
        if (Pay.isSubscribed(tel)) {
          s.state = "SUB_ACTIVE";
          return cont("Apni GramSheba Pro active.\n1.Unsubscribe (STOP)\n0.Back");
        }
        s.state = "SUB_CONFIRM";
        return cont(
          `GramSheba Pro:\n-Verified Mistri Top List\n-Daily Krishi Dam & Rain SMS\nDam ${config.subscriptionPrice}Tk/${config.subscriptionFrequency}\n1.Raji (Subscribe)\n0.Back`
        );
      }
      if (text === "0") return fin("GramSheba bebohar korar jonno dhonnobad!");
      return cont("Bhul input.\n" + MAIN_MENU(tel));
    }

    /* ═══════════════ FEATURE 1: LABOR DIRECTORY ═══════════════ */
    case "L_MENU": {
      if (text === "0") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      if (text === "1") {
        s.state = "L_FIND_SKILL";
        return cont("Kon Mistri lagbe?\n" + Labor.SKILLS.map((k, i) => `${i + 1}.${k}`).join("\n") + "\n0.Back");
      }
      if (text === "2") {
        s.state = "L_REG_NAME";
        return cont("Mistri Nibondhon:\nApnar nam likhun:\n0.Back");
      }
      if (text === "3" || text === "4") {
        const w = Labor.setAvailability(tel, text === "3");
        if (!w) return fin("Age Mistri hishebe nibondhon korun (Menu 1->2).");
        return fin(`${w.name}: Apnar status ekhon ${w.available ? "AVAILABLE" : "BUSY"}.`);
      }
      return cont("1-4 chapun. 0.Back");
    }

    case "L_FIND_SKILL": {
      if (text === "0") { s.state = "L_MENU"; return cont("Mistri Sheba:\n1.Mistri Khujun\n2.Nibondhon\n0.Back"); }
      const skill = Labor.SKILLS[Number(text) - 1];
      if (!skill) return cont("1-4 chapun.");
      s.data.skill = skill;
      s.state = "L_FIND_AREA";
      return cont("Elaka bachhun:\n" + Labor.AREAS.map((a, i) => `${i + 1}.${a}`).join("\n") + "\n0.Back");
    }

    case "L_FIND_AREA": {
      if (text === "0") { s.state = "L_FIND_SKILL"; return cont("Kon Mistri?\n" + Labor.SKILLS.map((k, i) => `${i + 1}.${k}`).join("\n")); }
      const area = Labor.AREAS[Number(text) - 1];
      if (!area) return cont("Thik number chapun.");
      const list = Labor.findWorkers({ skill: s.data.skill, area }).slice(0, 4);
      if (!list.length) return fin(`${area}-e ekhon kono ${s.data.skill} available nei. Pore cheshta korun.`);
      s.data.foundWorkers = list.map((w) => w.tel);
      s.state = "L_BOOK";
      return cont(
        `${s.data.skill} (${area}):\n` +
          list.map((w, i) => `${i + 1}.${w.name}${w.verified ? "*" : ""} Tk${w.rate}`).join("\n") +
          "\nBook korte 1-4 chapun\n0.Back"
      );
    }

    case "L_BOOK": {
      if (text === "0") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      const workerTel = s.data.foundWorkers?.[Number(text) - 1];
      if (!workerTel) return cont("Thik number chapun. 0.Back");
      const { booking, worker } = await Labor.bookWorker(tel, workerTel);
      return fin(`Booking #${booking.id} sofol!\n${worker.name} (${displayPhone(worker.tel)})\nDujoner kachhei SMS pathano hoyechhe.`);
    }

    case "L_REG_NAME": {
      if (text === "0") { s.state = "L_MENU"; return cont("Mistri Sheba:\n1.Mistri Khujun\n2.Nibondhon\n0.Back"); }
      if (text.length < 2) return cont("Nam kompokkhe 2 okkhor likhun:");
      s.data.name = text;
      s.state = "L_REG_SKILL";
      return cont("Apnar kajer dhoron:\n" + Labor.SKILLS.map((k, i) => `${i + 1}.${k}`).join("\n"));
    }

    case "L_REG_SKILL": {
      const skill = Labor.SKILLS[Number(text) - 1];
      if (!skill) return cont("1-4 chapun.");
      s.data.skill = skill;
      s.state = "L_REG_AREA";
      return cont("Apnar elaka:\n" + Labor.AREAS.map((a, i) => `${i + 1}.${a}`).join("\n"));
    }

    case "L_REG_AREA": {
      const area = Labor.AREAS[Number(text) - 1];
      if (!area) return cont("Thik number chapun.");
      s.data.area = area;
      s.state = "L_REG_RATE";
      return cont("Doinik mojuri (BDT) likhun (jemon 700):");
    }

    case "L_REG_RATE": {
      const w = Labor.registerWorker(tel, { name: s.data.name, skill: s.data.skill, area: s.data.area, rate: text });
      await sms(tel, T.workerRegistered(w));
      return fin(`Nibondhon sofol! ${w.name} (${w.skill}, ${w.area}, Tk ${w.rate}/day). Status: AVAILABLE.`);
    }

    /* ═══════════════ FEATURE 2: LOST & FOUND ═══════════════ */
    case "LF_MENU": {
      if (text === "0") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      if (text !== "1" && text !== "2") return cont("1.Harano\n2.Pawa\n0.Back");
      s.data.kind = text === "1" ? "lost" : "found";
      s.state = "LF_TYPE";
      return cont("Kisher report?\n" + LF.ITEM_TYPES.map((t, i) => `${i + 1}.${t}`).join("\n") + "\n0.Back");
    }

    case "LF_TYPE": {
      if (text === "0") { s.state = "LF_MENU"; return cont("1.Harano\n2.Pawa\n0.Back"); }
      const itemType = LF.ITEM_TYPES[Number(text) - 1];
      if (!itemType) return cont("1-3 chapun.");
      s.data.itemType = itemType;
      s.state = "LF_DIGITS";
      return cont(`${itemType}-er shesh 4 digit (ba 4-digit code) likhun:`);
    }

    case "LF_DIGITS": {
      const digits = LF.normalizeLast4(text);
      if (!digits) return cont("Thik 4-ti shongkha (digits) likhun (jemon 4821):");
      s.data.last4 = digits;
      s.state = "LF_AREA";
      return cont("Kon elakay?\n" + Labor.AREAS.map((a, i) => `${i + 1}.${a}`).join("\n"));
    }

    case "LF_AREA": {
      const area = Labor.AREAS[Number(text) - 1] || text;
      const { entry, match } = await LF.reportLostOrFound({
        kind: s.data.kind,
        itemType: s.data.itemType,
        last4: s.data.last4,
        area,
        tel,
      });
      if (match) {
        return fin(`MATCH PAWA GECHHE (#${match.id})!\n${match.itemType} (${match.last4})\nDujoner kachhei contact SMS pathano hoyechhe!`);
      }
      return fin(`Report #${entry.id} joma hoyechhe (${entry.kind.toUpperCase()} ${entry.itemType} ${entry.last4}). Match holei SMS paben.`);
    }

    /* ═══════════════ FEATURE 3: AGRI PRICE, WEATHER & MACHINERY ═══════════════ */
    case "A_MENU": {
      if (text === "0") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      if (text === "1") {
        s.state = "A_PRICE_AREA";
        return cont("Jela bachhun:\n" + Agri.AGRI_AREAS.map((a, i) => `${i + 1}.${a}`).join("\n") + "\n0.Back");
      }
      if (text === "2") {
        s.state = "A_FIND_TYPE";
        return cont("Kon jontro lagbe?\n" + Agri.MACHINE_TYPES.map((t, i) => `${i + 1}.${t}`).join("\n") + "\n0.Back");
      }
      if (text === "3") {
        s.state = "A_LIST_NAME";
        return cont("Jontro Bhara Din:\nMaliker nam likhun:\n0.Back");
      }
      return cont("1-3 chapun. 0.Back");
    }

    case "A_PRICE_AREA": {
      if (text === "0") { s.state = "A_MENU"; return cont("Krishi Sheba:\n1.Bazardor\n2.Jontro Bhara\n3.Jontro List\n0.Back"); }
      const area = Agri.AGRI_AREAS[Number(text) - 1];
      if (!area) return cont("Thik number chapun.");
      const data = Agri.getMarketWeather(area);
      await sms(tel, T.marketWeather(area, data));
      return fin(
        `${area} Bazardor:\nChal ${data.rice} | Alu ${data.potato}\nPeyaj ${data.onion} | Morich ${data.chili}\n${data.weather}\n(SMS pathano hoyechhe)`
      );
    }

    case "A_FIND_TYPE": {
      if (text === "0") { s.state = "A_MENU"; return cont("Krishi Sheba:\n1.Bazardor\n2.Jontro Bhara\n3.Jontro List\n0.Back"); }
      const type = Agri.MACHINE_TYPES[Number(text) - 1];
      if (!type) return cont("1-3 chapun.");
      s.data.mType = type;
      s.state = "A_FIND_AREA";
      return cont("Kon jelay lagbe?\n" + Agri.AGRI_AREAS.map((a, i) => `${i + 1}.${a}`).join("\n") + "\n0.Back");
    }

    case "A_FIND_AREA": {
      if (text === "0") { s.state = "A_FIND_TYPE"; return cont("Kon jontro?\n" + Agri.MACHINE_TYPES.map((t, i) => `${i + 1}.${t}`).join("\n")); }
      const area = Agri.AGRI_AREAS[Number(text) - 1];
      if (!area) return cont("Thik number chapun.");
      const list = Agri.findMachinery({ type: s.data.mType, area }).slice(0, 4);
      if (!list.length) return fin(`${area}-e ekhon kono ${s.data.mType} nei. Pore cheshta korun.`);
      s.data.machines = list.map((m) => m.id);
      s.state = "A_BOOK";
      return cont(
        `${s.data.mType} (${area}):\n` +
          list.map((m, i) => `${i + 1}.${m.ownerName} Tk${m.ratePerHour}/hr`).join("\n") +
          "\nBook korte 1-4 chapun\n0.Back"
      );
    }

    case "A_BOOK": {
      if (text === "0") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      const machineId = s.data.machines?.[Number(text) - 1];
      if (!machineId) return cont("Thik number chapun.");
      const { booking, machine } = await Agri.bookMachinery(tel, machineId);
      return fin(`Booking #${booking.id} sofol!\n${machine.type} (${machine.ownerName}: ${displayPhone(machine.ownerTel)})\nDujoner kachhei SMS gechhe.`);
    }

    case "A_LIST_NAME": {
      if (text === "0") { s.state = "A_MENU"; return cont("1.Bazardor\n2.Jontro Bhara\n3.Jontro List"); }
      s.data.ownerName = text;
      s.state = "A_LIST_TYPE";
      return cont("Jontrer dhoron:\n" + Agri.MACHINE_TYPES.map((t, i) => `${i + 1}.${t}`).join("\n"));
    }

    case "A_LIST_TYPE": {
      const type = Agri.MACHINE_TYPES[Number(text) - 1];
      if (!type) return cont("1-3 chapun.");
      s.data.mType = type;
      s.state = "A_LIST_AREA";
      return cont("Jela bachhun:\n" + Agri.AGRI_AREAS.map((a, i) => `${i + 1}.${a}`).join("\n"));
    }

    case "A_LIST_AREA": {
      const area = Agri.AGRI_AREAS[Number(text) - 1];
      if (!area) return cont("Thik number chapun.");
      s.data.mArea = area;
      s.state = "A_LIST_RATE";
      return cont("Ghontay bhara (BDT) likhun (jemon 800):");
    }

    case "A_LIST_RATE": {
      const m = await Agri.listMachinery(tel, {
        ownerName: s.data.ownerName,
        type: s.data.mType,
        area: s.data.mArea,
        ratePerHour: text,
      });
      return fin(`Jontro #${m.id} list hoyechhe! ${m.type} (${m.area}, Tk ${m.ratePerHour}/hr).`);
    }

    /* ═══════════════ SUBSCRIPTION ═══════════════ */
    case "SUB_CONFIRM": {
      if (text !== "1") { s.state = "MAIN"; return cont(MAIN_MENU(tel)); }
      Pay.recordConsent(tel, "ussd", `USSD GramSheba Pro BDT ${config.subscriptionPrice}/${config.subscriptionFrequency} - 1.Raji`);
      try {
        await register(tel);
        return fin("Onurodh grohon kora hoyechhe. Confirm SMS ashle GramSheba Pro chalu hobe.");
      } catch (err) {
        log.error("sub.register.err", { error: err.message });
        return fin("Ekhon subscribe kora jachhe na. Pore cheshta korun.");
      }
    }

    case "SUB_ACTIVE": {
      if (text === "1") {
        await unregister(tel);
        Pay.mirrorSubscription(tel, "UNREGISTERED");
        return fin("GramSheba Pro bondho kora hoyechhe.");
      }
      s.state = "MAIN";
      return cont(MAIN_MENU(tel));
    }

    default:
      s.state = "MAIN";
      return cont(MAIN_MENU(tel));
  }
}
