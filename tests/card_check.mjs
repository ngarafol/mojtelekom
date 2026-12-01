/**
 * Provjera logike kartice bez browsera: DOM stubovi + lažni `hass`.
 * Pokreće se iz pytest-a (tests/test_card.py), a može i direktno: `node tests/card_check.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

class ShadowRootStub {
  constructor() {
    this._html = "";
    this.writes = 0;
  }
  set innerHTML(value) {
    this.writes += 1;
    this._html = value;
  }
  get innerHTML() {
    return this._html;
  }
  querySelectorAll() {
    return [];
  }
}

class HTMLElementStub {
  constructor() {
    this.shadowRoot = new ShadowRootStub();
  }
  attachShadow() {
    return this.shadowRoot;
  }
}

globalThis.HTMLElement = HTMLElementStub;
globalThis.window = globalThis;
globalThis.customElements = { define: () => {}, get: () => undefined };

const cardPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..", "custom_components", "moj_telekom", "www", "moj-telekom-card.js",
);
eval(readFileSync(cardPath, "utf8")); // kartica se izlaže na window.* (i za konzolu i za test)

const Card = globalThis.MojTelekomCard;
assert.ok(Card, "kartica nije izložila MojTelekomCard");

const MINUTE = 60 * 1000;
const ENTRY = "entry123";
const entity = (feature) => ({
  entity_id: `sensor.b${feature}`,
  unique_id: `${ENTRY}_385991234567_${feature}`,
  platform: "moj_telekom",
  device_id: "dev1",
});

const hass = {
  devices: { dev1: { name: "Moj Telekom 099 1234567" } },
  entities: Object.fromEntries(
    ["prepaid", "usage", "valid_until", "options", "status"]
      .map((feature) => [entity(feature).entity_id, entity(feature)])
      .concat([["sensor.drugi", { entity_id: "sensor.drugi", unique_id: "x", platform: "druga_integracija", device_id: "dev2" }]]),
  ),
  states: {
    "sensor.bprepaid": {
      state: "3.62",
      attributes: {
        device_class: "monetary", feature: "prepaid", unit_of_measurement: "EUR",
        msisdn: "385991234567", tarifa: "Simpa", vrijedi_do: "2027-01-10",
        aktivne_opcije: [{ naziv: "Internet Tjedan", vrijedi_do: null }],
        azurirano: new Date(Date.now() - 7 * MINUTE).toISOString(),
      },
    },
    "sensor.busage": { state: "52440.43", attributes: { feature: "usage", unit_of_measurement: "MB" } },
    "sensor.bvalid_until": { state: "2027-01-10", attributes: { feature: "valid_until", device_class: "date" } },
    "sensor.boptions": { state: "Internet Tjedan", attributes: { feature: "options" } },
    "sensor.bstatus": { state: "active", attributes: { feature: "status", msisdn: "385991234567" } },
    "sensor.drugi": { state: "1", attributes: {} },
  },
};

const render = (config = {}, data = hass) => {
  const card = new Card();
  card.setConfig(config);
  card.hass = data;
  return card;
};

// 1) grupiranje: samo naši entiteti, jedan broj, ispravno razvrstane značajke
const groups = Card.groupNumbers(hass);
assert.equal(groups.length, 1, "mora biti točno jedna grupa (tuđi entitet se ignorira)");
assert.equal(groups[0].msisdn, "385991234567");
for (const feature of ["prepaid", "usage", "valid_until", "options", "status"]) {
  assert.ok(groups[0][feature], `značajka ${feature} mora biti prepoznata`);
}

// 2) prepoznavanje preživi preimenovanje entity_id (feature atribut ostaje)
const renamed = structuredClone(hass);
const movedEntry = renamed.entities["sensor.bprepaid"];
delete renamed.entities["sensor.bprepaid"];
movedEntry.entity_id = "sensor.moj_preimenovani_bon";
renamed.entities[movedEntry.entity_id] = movedEntry;
renamed.states["sensor.moj_preimenovani_bon"] = renamed.states["sensor.bprepaid"];
delete renamed.states["sensor.bprepaid"];
assert.ok(Card.groupNumbers(renamed)[0].prepaid, "prepoznavanje ide po atributu feature, ne po imenu");

// 3) formatiranje i pomoćne funkcije
assert.match(Card.fmtDate("2027-01-10"), /10\.?\s*0?1\.?\s*2027/, "datum u hrvatskom zapisu");
assert.equal(Card.fmtDate(null), null);
assert.equal(Card.fmtNumber("nepoznato"), null);
assert.equal(Card.fmtMsisdn("385991234567"), "099 1234567");
assert.equal(Card.relTime(new Date(Date.now() - 5 * MINUTE).toISOString()), "prije 5 min");
assert.equal(Card.relTime(new Date(Date.now() - 3 * 60 * MINUTE).toISOString()), "prije 3 h");
assert.equal(Card.relTime(new Date(Date.now() - 2 * 24 * 60 * MINUTE).toISOString()), "prije 2 d");
assert.equal(Card.normalizeMsisdn("+385 99 123 4567"), "991234567");
assert.equal(Card.normalizeMsisdn("385991234567"), "991234567");
assert.equal(Card.normalizeMsisdn("0991234567"), "991234567");
assert.ok(Card.daysLeft("2030-01-01") > 1000, "daysLeft računa dane do datuma");
assert.equal(Card.daysLeft(null), null);
assert.equal(Card.daysLabel(1), "dan");
assert.equal(Card.daysLabel(2), "dana");
assert.equal(Card.daysLabel(21), "dan");
assert.equal(Card.daysLabel(90), "dana");

// 4) render: brand traka, hero bon, prsten, statistike, chips, starost
const card = render({ title: "Moj Telekom" });
const html = card.shadowRoot.innerHTML;
assert.match(html, /Moj Telekom/);
assert.match(html, /class="live[^"]*"/, "live indikator u brand traci");
assert.match(html, /1 broj · ukupno 3,62 EUR/, "sažetak u zaglavlju");
assert.match(html, /class="tile"/);
assert.match(html, /class="dot live-dot"/, "aktivan status pulsira");
assert.match(html, /class="tag">Simpa</, "tarifa je oznaka uz broj");
assert.match(html, /data-count="3.62">3,62</, "bon je veliki animirani broj");
assert.match(html, /class="unit">EUR</, "valuta uz bon");
assert.match(html, /Stanje bona/, "oznaka hero vrijednosti");
assert.match(html, /class="ring/, "prsten valjanosti");
assert.match(html, /class="ring-wrap"[^>]*>/);
assert.match(html, /class="ring-text"><b>\d+<\/b><span>dana<\/span>/, "broj i opis dana centrirani u prstenu");
assert.match(html, /Vrijedi do<\/span>\s*<span class="v">10\.\s?01\.\s?2027/, "datum do kojeg vrijedi");
assert.match(html, /Preostali promet/);
assert.match(html, /52\.440 MB/, "preostali promet s jedinicom");
assert.match(html, /class="chip"><ha-icon icon="mdi:bolt"><\/ha-icon>Internet Tjedan</, "opcije su chips");
assert.match(html, /prije 7 min/, "starost podataka");
assert.doesNotMatch(html, /druga_integracija/, "tuđi entiteti ne smiju u karticu");
assert.doesNotMatch(html, /tile low/, "bon 3.62 EUR uz prag 3 ne smije biti crven");
assert.doesNotMatch(html, /class="spark"/, "jedan uzorak još ne daje sparkline");

// 5) prag za nizak bon + oznaka
const lowCard = render({ low_balance: 3 }, {
  ...hass,
  states: { ...hass.states, "sensor.bprepaid": { ...hass.states["sensor.bprepaid"], state: "2.5" } },
});
const lowHtml = lowCard.shadowRoot.innerHTML;
assert.match(lowHtml, /class="tile low"/, "bon 2.5 EUR uz prag 3 mora biti crven");
assert.match(lowHtml, /nizak bon/, "jasna oznaka niskog bona");

// 6) sparkline nakon što se bon promijeni (povijest iz stvarnih očitanja)
const historyCard = render({}, hass);
historyCard.hass = { ...hass, states: { ...hass.states, "sensor.bprepaid": { ...hass.states["sensor.bprepaid"], state: "5.00" } } };
historyCard.hass = { ...hass, states: { ...hass.states, "sensor.bprepaid": { ...hass.states["sensor.bprepaid"], state: "4.00" } } };
const historyHtml = historyCard.shadowRoot.innerHTML;
assert.match(historyHtml, /class="spark"/, "s 3 uzorka crta se sparkline");
assert.match(historyHtml, /class="dot-end"/, "zadnja točka je označena");

// 7) bez senzora opcija: fallback na atribut + "nema aktivnih opcija"
const noOptions = structuredClone(hass);
delete noOptions.entities["sensor.boptions"];
delete noOptions.states["sensor.boptions"];
assert.match(render({}, noOptions).shadowRoot.innerHTML, /Internet Tjedan/, "fallback na atribut aktivne_opcije");

const emptyOptions = structuredClone(noOptions);
emptyOptions.states["sensor.bprepaid"].attributes.aktivne_opcije = [];
assert.match(render({}, emptyOptions).shadowRoot.innerHTML, /nema aktivnih opcija/);

// 8) lokacija (labels) — broj glavni red, lokacija ispod
const labelled = render({ labels: { "099 1234567": "Vikendica" } });
const labelledHtml = labelled.shadowRoot.innerHTML;
assert.match(labelledHtml, /class="who" title="099 1234567">099 1234567</, "s oznakom je broj glavni red");
assert.match(labelledHtml, /class="location"><ha-icon[^>]*><\/ha-icon>Vikendica</, "lokacija ispod broja");
assert.match(render({ labels: { "385991234567": "Ured" } }).shadowRoot.innerHTML, />Ured</, "ključ smije biti i međunarodni");

// 9) broj se ne ponavlja ispod naziva ako je uređaj nazvan po broju
assert.doesNotMatch(render({}).shadowRoot.innerHTML, /class="location">0?99/, "broj se ne ponavlja");
const renamedDevice = structuredClone(hass);
renamedDevice.devices.dev1.name = "Markov mobitel";
assert.match(render({}, renamedDevice).shadowRoot.innerHTML, /099 1234567/, "preimenovan uređaj pokaže broj");

// 10) prazno stanje + skelet
const empty = new Card();
empty.setConfig({});
empty.hass = { entities: {}, states: {}, devices: {} };
assert.match(empty.shadowRoot.innerHTML, /Čekam prvi dohvat/);
assert.match(empty.shadowRoot.innerHTML, /class="sk"/);

// 11) bez suvišnog rendera (to je uzrok "titranja") i deterministički HTML
const stable = render({});
const writes = stable.shadowRoot.writes;
const firstHtml = stable.shadowRoot.innerHTML;
stable.hass = { ...hass };
stable.hass = { ...hass };
assert.equal(stable.shadowRoot.writes, writes, "isti podaci ne smiju ponovno pisati innerHTML");
assert.equal(stable.shadowRoot.innerHTML, firstHtml, "HTML mora biti deterministički (bez random id-eva)");

// stvarna promjena podataka mora osvježiti karticu i dovesti animirani broj na cilj
stable.hass = { ...hass, states: { ...hass.states, "sensor.bprepaid": { ...hass.states["sensor.bprepaid"], state: "1.00" } } };
assert.ok(stable.shadowRoot.writes > writes, "promjena podataka mora osvježiti karticu");
assert.match(stable.shadowRoot.innerHTML, /data-count="1">1,00</);

// 12) hrvatski plural
assert.equal(Card.pluralBroj(1), "1 broj");
assert.equal(Card.pluralBroj(3), "3 broja");
assert.equal(Card.pluralBroj(5), "5 brojeva");
assert.equal(Card.pluralBroj(21), "21 broj");
assert.equal(Card.pluralBroj(22), "22 broja");
assert.equal(Card.pluralBroj(11), "11 brojeva");

console.log("kartica: sve provjere prošle");
