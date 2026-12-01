/**
 * Moj Telekom kartica — dolazi s integracijom; nije potreban HACS frontend ni ručno
 * dodavanje resursa.
 *
 * Prikazuje po broju: veliki bon (animiran), prsten za valjanost, sparkline povijesti
 * bona, preostali promet, tarifu, aktivne opcije i status — uz oznaku starosti podataka.
 * Entitete nalazi sama (platforma `moj_telekom`) i grupira ih po uređaju:
 *   type: custom:moj-telekom-card
 */

const MOJ_TELEKOM_VERSION = "0.11.1";

// Redoslijed je bitan: "valid_until" sadrži donju crtu, pa se traži prije ostalih.
const KNOWN_FEATURES = ["valid_until", "prepaid", "usage", "options", "status"];

const DEFAULT_CONFIG = {
  title: "Moj Telekom",
  low_balance: 3,
  sparkline: true,
};

const HISTORY_LIMIT = 48;      // koliko uzoraka bona pamtimo za sparkline
const STALE_MINUTES = 90;      // kad podatke proglasimo starima (kartica to vizualno kaže)

/** "2027-01-10" -> "10.01.2027." */
function fmtDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString("hr-HR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Broj u hrvatskom zapisu; null ako vrijednost nije broj (npr. "unknown"). */
function fmtNumber(value, digits = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return num.toLocaleString("hr-HR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "385991234567" -> "099 1234567" (samo za prikaz). */
function fmtMsisdn(msisdn) {
  return msisdn && msisdn.startsWith("385") && msisdn.length === 12
    ? `0${msisdn.slice(3, 5)} ${msisdn.slice(5)}`
    : msisdn;
}

/** "385998331732" / "+385 99 833 1732" / "099 8331732" -> "998331732" (za usporedbu). */
function normalizeMsisdn(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.replace(/^385/, "").replace(/^0+/, "");
}

/** ISO -> "prije 7 min" / "prije 2 h" / "prije 3 d" */
function relTime(value) {
  if (!value) return null;
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return null;
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return "upravo sada";
  if (minutes < 60) return `prije ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `prije ${hours} h`;
  return `prije ${Math.round(hours / 24)} d`;
}

/** Koliko je sati prošlo od ISO vremena (Infinity ako nema). */
function hoursSince(value) {
  const then = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(then) ? Infinity : (Date.now() - then) / 3600000;
}

/** Hrvatski plural za "broj": 1 broj, 2 broja, 5 brojeva, 21 broj... */
function pluralBroj(count) {
  const last = count % 10;
  const lastTwo = count % 100;
  if (last === 1 && lastTwo !== 11) return `${count} broj`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} broja`;
  return `${count} brojeva`;
}

/** "dana" uz broj: 1 dan, 2 dana, 21 dan... */
function daysLabel(days) {
  const last = days % 10;
  const lastTwo = days % 100;
  return last === 1 && lastTwo !== 11 ? "dan" : "dana";
}

/** Koliko dana vrijedi kartica/broj (null ako datum nije poznat). */
function daysLeft(value) {
  if (!value) return null;
  const until = new Date(value);
  if (Number.isNaN(until.getTime())) return null;
  return Math.ceil((until.getTime() - Date.now()) / 86400000);
}

/** Kojoj značajki pripada entitet — iz atributa `feature` na senzoru. */
function featureOf(hass, entityId) {
  const feature = hass.states?.[entityId]?.attributes?.feature;
  return KNOWN_FEATURES.includes(feature) ? feature : null;
}

/** Grupira entitete integracije po uređaju (broju). */
function groupNumbers(hass) {
  const groups = new Map();
  for (const entry of Object.values(hass.entities || {})) {
    if (entry.platform !== "moj_telekom") continue;
    const state = hass.states?.[entry.entity_id];
    if (!state) continue;
    const key = entry.device_id || state.attributes.msisdn || entry.entity_id;
    if (!groups.has(key)) {
      groups.set(key, {
        name: hass.devices?.[key]?.name || state.attributes.msisdn || key,
        msisdn: state.attributes.msisdn,
      });
    }
    groups.get(key)[featureOf(hass, entry.entity_id) || "status"] = state;
  }
  return [...groups.values()];
}

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);

const STYLES = `
  :host { display: block; --mt-accent: #e00074; --mt-accent-2: #ff4d9d; }
  ha-card {
    padding: 0; overflow: hidden;
    background: var(--card-background-color);
    border: 1px solid var(--divider-color);
  }

  /* ── brand traka ───────────────────────────────────────────── */
  .brand {
    position: relative; overflow: hidden;
    display: flex; align-items: center; gap: 12px;
    padding: 16px 18px;
    color: #fff;
    background: linear-gradient(115deg, #b3005c 0%, var(--mt-accent) 45%, #a3178c 100%);
  }
  .brand::after {
    content: ""; position: absolute; inset: 0;
    background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.22) 50%, transparent 65%);
    transform: translateX(-120%);
    animation: mtShimmer 7s ease-in-out infinite;
    pointer-events: none;
  }
  .brand ha-icon { --mdc-icon-size: 30px; filter: drop-shadow(0 2px 6px rgba(0,0,0,.28)); }
  .brand-text { display: flex; flex-direction: column; line-height: 1.2; min-width: 0; }
  .brand-title { font-size: 1.05rem; font-weight: 700; letter-spacing: -.01em; }
  .brand-sub { font-size: .76rem; opacity: .88; }
  .live {
    margin-left: auto; display: inline-flex; align-items: center; gap: 6px;
    font-size: .7rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase;
    padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.16);
    backdrop-filter: blur(4px);
  }
  .live .pulse { width: 7px; height: 7px; border-radius: 50%; background: #4ade80; animation: mtPulse 2.4s ease-in-out infinite; }
  .live.stale .pulse { background: #fbbf24; }

  /* ── mreža brojeva ─────────────────────────────────────────── */
  .grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(268px, 1fr));
    gap: 16px; padding: 16px 18px 18px;
  }

  .tile {
    position: relative; border-radius: 18px; padding: 16px 16px 14px;
    border: 1px solid var(--divider-color);
    background:
      radial-gradient(120% 90% at 0% 0%, rgba(224,0,116,.08), transparent 60%),
      var(--card-background-color);
    box-shadow: 0 1px 2px rgba(0,0,0,.25);
    transition: border-color .18s ease, box-shadow .18s ease, background-color .18s ease;
    animation: mtEnter .42s cubic-bezier(.2,.7,.3,1) both;
    animation-delay: calc(var(--i, 0) * 70ms);
  }
  /* Hover NAMJERNO ne mijenja geometriju (pomicanje pod mišem titra na rubu). */
  .tile:hover {
    border-color: rgba(224,0,116,.55);
    box-shadow: 0 10px 32px rgba(224,0,116,.18), 0 1px 2px rgba(0,0,0,.25);
  }
  .tile:hover .amount .value { text-shadow: 0 0 22px rgba(224,0,116,.45); }
  .tile.low { border-color: var(--error-color); box-shadow: inset 0 0 0 1px var(--error-color); }
  .tile.low .amount .value { color: var(--error-color); }

  .tile-head { display: flex; align-items: center; gap: 8px; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--success-color, #43a047); flex: none; }
  .dot.bad { background: var(--error-color); }
  .dot.unknown { background: var(--secondary-text-color); }
  .dot.live-dot { animation: mtPulse 2.4s ease-in-out infinite; }
  .who { font-weight: 700; font-size: .95rem; font-variant-numeric: tabular-nums; }
  .tag {
    margin-left: auto; font-size: .68rem; font-weight: 600; letter-spacing: .04em;
    text-transform: uppercase; color: var(--secondary-text-color);
    border: 1px solid var(--divider-color); border-radius: 999px; padding: 2px 8px;
  }
  .location {
    margin-top: 2px; font-size: .8rem; color: var(--secondary-text-color);
    display: flex; align-items: center; gap: 6px;
  }
  .location ha-icon { --mdc-icon-size: 15px; }
  .badge-low {
    margin-top: 8px; display: inline-block; font-size: .68rem; font-weight: 700;
    letter-spacing: .06em; text-transform: uppercase; color: var(--error-color);
    border: 1px solid var(--error-color); border-radius: 999px; padding: 2px 8px;
  }

  /* ── glavna vrijednost + prsten ────────────────────────────── */
  .hero { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
  .amount { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
  .amount .value {
    font-size: 2.5rem; font-weight: 800; letter-spacing: -.045em; line-height: 1;
    font-variant-numeric: tabular-nums; transition: text-shadow .18s ease;
  }
  .amount .unit { font-size: 1rem; font-weight: 600; color: var(--secondary-text-color); }
  .hero-label {
    margin-top: 6px; font-size: .7rem; font-weight: 600; text-transform: uppercase;
    letter-spacing: .1em; color: var(--secondary-text-color);
    display: flex; align-items: center; gap: 8px;
  }
  .hero-label::after { content: ""; flex: 1; height: 1px; background: var(--divider-color); }

  /* Prsten i broj su u istom kontejneru i centrirani gridom — prije su se poklapali
     negativnom marginom, pa ih je gap hero reda gurao izvan centra. */
  .ring-wrap {
    position: relative; width: 48px; height: 48px; flex: none; margin-left: auto;
    display: grid; place-items: center;
  }
  .ring { position: absolute; inset: 0; width: 48px; height: 48px; transform: rotate(-90deg); }
  .ring circle { fill: none; stroke-width: 3.6; stroke-linecap: round; }
  .ring .bg { stroke: var(--divider-color); }
  .ring .fg { stroke: var(--mt-accent); transition: stroke-dasharray .6s ease, stroke .3s ease; }
  .ring.warn .fg { stroke: var(--warning-color, #f59e0b); }
  .ring.crit .fg { stroke: var(--error-color); }
  .ring-text {
    position: relative; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 1px;
    line-height: 1; text-align: center; white-space: nowrap;
    color: var(--secondary-text-color); font-variant-numeric: tabular-nums;
  }
  .ring-text b { font-size: 1rem; font-weight: 700; line-height: 1.05; color: var(--primary-text-color); }
  .ring-text b.long { font-size: .8rem; }   /* 3+ znamenke (npr. 402 dana) */
  .ring-text span { font-size: .56rem; letter-spacing: .02em; }

  /* ── sparkline ─────────────────────────────────────────────── */
  .spark-wrap { margin-top: 10px; height: 34px; }
  .spark { width: 100%; height: 34px; display: block; overflow: visible; }
  .spark .dot-end { animation: mtPulse 2.6s ease-in-out infinite; }

  /* ── statistike ────────────────────────────────────────────── */
  .stats { margin-top: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .stat {
    display: flex; align-items: center; gap: 8px; padding: 8px 9px;
    border-radius: 12px; background: rgba(127,127,127,.08);
    min-width: 0;
  }
  .stat .ico {
    width: 26px; height: 26px; border-radius: 8px; flex: none;
    display: grid; place-items: center; background: rgba(224,0,116,.12); color: var(--mt-accent);
  }
  .stat .ico ha-icon { --mdc-icon-size: 16px; }
  .stat .body { min-width: 0; display: flex; flex-direction: column; }
  .stat .k { font-size: .64rem; text-transform: uppercase; letter-spacing: .07em; color: var(--secondary-text-color); }
  .stat .v { font-size: .84rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .stat.wide { grid-column: span 2; }

  /* ── opcije ────────────────────────────────────────────────── */
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
  .chip {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: .73rem; font-weight: 600; padding: 3px 9px; border-radius: 999px;
    color: #fff; background: linear-gradient(120deg, var(--mt-accent), var(--mt-accent-2));
    box-shadow: 0 2px 10px rgba(224,0,116,.3);
  }
  .chip ha-icon { --mdc-icon-size: 13px; }
  .chip.none {
    background: transparent; border: 1px dashed var(--divider-color); color: var(--secondary-text-color);
    box-shadow: none; font-weight: 500;
  }

  /* ── podnožje ──────────────────────────────────────────────── */
  .foot {
    margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--divider-color);
    display: flex; align-items: center; gap: 8px;
    font-size: .7rem; color: var(--secondary-text-color);
  }
  .foot .stale { margin-left: auto; color: var(--warning-color, #f59e0b); font-weight: 600; }

  /* ── prazno / skelet ───────────────────────────────────────── */
  .empty { padding: 20px 18px; color: var(--secondary-text-color); font-size: .9rem; }
  .empty b { color: var(--primary-text-color); }
  .skeleton { padding: 16px 18px 18px; display: grid; gap: 12px; }
  .sk {
    border-radius: 14px; height: 108px;
    background: linear-gradient(100deg, rgba(127,127,127,.10) 30%, rgba(127,127,127,.22) 50%, rgba(127,127,127,.10) 70%);
    background-size: 220% 100%;
    animation: mtShimmerBg 1.4s ease-in-out infinite;
  }

  @keyframes mtPulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  @keyframes mtShimmer { 0%, 55% { transform: translateX(-120%); } 75%, 100% { transform: translateX(120%); } }
  @keyframes mtEnter { from { opacity: 0; transform: scale(.985); } to { opacity: 1; transform: none; } }
  @keyframes mtShimmerBg { from { background-position: 120% 0; } to { background-position: -120% 0; } }

  @media (prefers-reduced-motion: reduce) {
    .brand::after, .dot.live-dot, .spark .dot-end, .live .pulse { animation: none; }
    .tile { animation: none; }
    .sk { animation: none; }
    .ring .fg { transition: none; }
  }
  @media (max-width: 420px) {
    .amount .value { font-size: 2.1rem; }
    .ring-wrap { display: none; }
  }
`;

const ICONS = {
  valid_until: "mdi:calendar-check",
  usage: "mdi:web",
  status: "mdi:cellphone",
  options: "mdi:bolt",
  location: "mdi:map-marker",
};

class MojTelekomCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { ...DEFAULT_CONFIG };
    this._lastHtml = null;
    this._history = {};       // msisdn -> [{ t, v }] za sparkline
    this._shown = {};         // msisdn -> zadnja prikazana vrijednost (za count-up)
  }

  setConfig(config) {
    this._config = { ...DEFAULT_CONFIG, ...config };
  }

  set hass(hass) {
    this._hass = hass;
    this._remember();
    this._render();
  }

  getCardSize() {
    return 3 + 5 * Math.max(1, groupNumbers(this._hass || {}).length);
  }

  /** Pamti bon po broju za sparkline (samo kad se stvarno promijeni). */
  _remember() {
    for (const group of groupNumbers(this._hass || {})) {
      const value = Number(group.prepaid?.state);
      if (!Number.isFinite(value)) continue;
      const key = normalizeMsisdn(group.msisdn) || group.name;
      const history = (this._history[key] ||= []);
      const last = history[history.length - 1];
      const changed = !last || last.v !== value;
      const oldEnough = !last || Date.now() - last.t > 10 * 60000;
      if (changed || oldEnough) {
        history.push({ t: Date.now(), v: value });
        if (history.length > HISTORY_LIMIT) history.shift();
      }
    }
  }

  /** SVG sparkline (bez vanjskih biblioteka). */
  _sparkline(points, key = "x") {
    if (!Array.isArray(points) || points.length < 2) return "";
    const w = 100;
    const h = 34;
    const pad = 2;
    const values = points.map((point) => point.v);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const step = (w - pad * 2) / (points.length - 1);
    const coords = points.map((point, index) => [
      pad + index * step,
      h - pad - ((point.v - min) / span) * (h - pad * 2),
    ]);
    const line = coords.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const area = `${line} L${(w - pad).toFixed(1)},${h} L${pad},${h} Z`;
    const [endX, endY] = coords[coords.length - 1];
    // Id mora biti deterministički: slučajni bi mijenjao HTML pri svakom renderu
    // (pa bi se kartica stalno ponovno iscrtavala i titrala).
    const gradient = `spark-${String(key).replace(/\W/g, "")}`;
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(224,0,116,.45)"/>
        <stop offset="100%" stop-color="rgba(224,0,116,0)"/>
      </linearGradient></defs>
      <path d="${area}" fill="url(#${gradient})"/>
      <path d="${line}" fill="none" stroke="var(--mt-accent)" stroke-width="1.6"
            stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle class="dot-end" cx="${endX.toFixed(1)}" cy="${endY.toFixed(1)}" r="2.2" fill="var(--mt-accent)"/>
    </svg>`;
  }

  /** Prsten s brojem dana do isteka. */
  _ring(days, until) {
    if (days === null) return "";
    const scale = 365;
    const fraction = Math.max(0, Math.min(1, days / scale));
    const dash = (fraction * 100).toFixed(1);
    const level = days < 0 ? "crit" : days < 14 ? "crit" : days < 45 ? "warn" : "";
    const number = days < 0 ? "0" : String(days);
    const caption = days < 0 ? "isteklo" : daysLabel(days);
    return `<div class="ring-wrap" title="vrijedi do ${escapeHtml(fmtDate(until) || "—")}">
      <svg class="ring${level ? ` ${level}` : ""}" viewBox="0 0 40 40" aria-hidden="true">
        <circle class="bg" cx="20" cy="20" r="16" pathLength="100"/>
        <circle class="fg" cx="20" cy="20" r="16" pathLength="100"
                stroke-dasharray="${dash} 100"/>
      </svg>
      <div class="ring-text"><b${number.length >= 3 ? ' class="long"' : ""}>${escapeHtml(number)}</b><span>${escapeHtml(caption)}</span></div>
    </div>`;
  }

  _stat(icon, label, value, wide = false) {
    if (value == null || value === "") return "";
    return `<div class="stat${wide ? " wide" : ""}">
      <span class="ico"><ha-icon icon="${escapeHtml(icon)}"></ha-icon></span>
      <span class="body"><span class="k">${escapeHtml(label)}</span>
      <span class="v">${escapeHtml(value)}</span></span></div>`;
  }

  _tile(group, index) {
    const { prepaid, usage, valid_until: until, options, status } = group;
    const balance = prepaid ? Number(prepaid.state) : NaN;
    const hasBalance = Number.isFinite(balance);
    const low = hasBalance && balance <= Number(this._config.low_balance);

    const heroValue = hasBalance ? fmtNumber(balance) : fmtNumber(usage?.state, 0);
    const heroUnit = hasBalance ? (prepaid.attributes.unit_of_measurement || "EUR") : "MB";
    const heroLabel = hasBalance ? "Stanje bona" : usage ? "Preostali promet" : "Nema podataka";

    const untilValue = until ? until.state : prepaid?.attributes.vrijedi_do;
    const days = daysLeft(untilValue);

    const optionNames = options
      ? options.state
      : (prepaid?.attributes.aktivne_opcije || []).map((option) => option.naziv);
    const chips = Array.isArray(optionNames) ? optionNames : (optionNames || "").split(", ").filter(Boolean);

    const statusState = status?.state;
    const dotClass = statusState == null ? "unknown" : statusState === "active" ? "live-dot" : "bad";
    const updatedAt = status?.attributes.azurirano || prepaid?.attributes.azurirano;
    const updated = relTime(updatedAt);
    const stale = hoursSince(updatedAt) > STALE_MINUTES / 60;

    const national = fmtMsisdn(group.msisdn);
    const key = normalizeMsisdn(group.msisdn);
    const label = Object.entries(this._config.labels || {}).find(
      ([candidate]) => normalizeMsisdn(candidate) === key,
    )?.[1];
    const primary = label ? (national || group.msisdn || group.name) : group.name;
    const location = label || null;
    const subtitle = !label && national && !String(group.name).includes(national) ? national : "";

    const spark = this._config.sparkline === false ? "" : this._sparkline(this._history[key], key);

    return `<article class="tile${low ? " low" : ""}" style="--i:${index}">
      <div class="tile-head">
        <span class="dot ${dotClass}"></span>
        <span class="who" title="${escapeHtml(primary)}">${escapeHtml(primary)}</span>
        ${prepaid?.attributes.tarifa ? `<span class="tag">${escapeHtml(prepaid.attributes.tarifa)}</span>` : ""}
      </div>
      ${location
        ? `<div class="location"><ha-icon icon="${ICONS.location}"></ha-icon>${escapeHtml(location)}</div>`
        : subtitle
          ? `<div class="location">${escapeHtml(subtitle)}</div>`
          : ""}
      ${low ? `<div class="badge-low">nizak bon</div>` : ""}

      <div class="hero">
        <div class="amount">
          <span class="value" data-count="${hasBalance ? balance : ""}">${heroValue == null ? "—" : escapeHtml(heroValue)}</span>
          ${heroValue == null ? "" : `<span class="unit">${escapeHtml(heroUnit)}</span>`}
        </div>
        ${this._ring(days, untilValue)}
      </div>
      <div class="hero-label">${escapeHtml(heroLabel)}</div>

      ${spark ? `<div class="spark-wrap">${spark}</div>` : ""}

      <div class="stats">
        ${this._stat(ICONS.valid_until, "Vrijedi do", fmtDate(untilValue))}
        ${this._stat(ICONS.usage, "Preostali promet", usage ? `${fmtNumber(usage.state, 0)} MB` : null)}
        ${this._stat(ICONS.status, "Status", statusState && statusState !== "active" ? statusState : null)}
      </div>

      <div class="chips">${
        chips.length
          ? chips.map((name) => `<span class="chip"><ha-icon icon="${ICONS.options}"></ha-icon>${escapeHtml(name)}</span>`).join("")
          : `<span class="chip none">nema aktivnih opcija</span>`
      }</div>

      <div class="foot">
        <ha-icon icon="mdi:clock-outline" style="--mdc-icon-size:14px"></ha-icon>
        <span>${escapeHtml(updated || "bez podataka")}</span>
        ${stale ? `<span class="stale">podaci su stari</span>` : ""}
      </div>
    </article>`;
  }

  _build() {
    const groups = groupNumbers(this._hass || {});
    const balances = groups.map((group) => Number(group.prepaid?.state)).filter(Number.isFinite);
    const total = balances.length ? fmtNumber(balances.reduce((sum, value) => sum + value, 0)) : null;
    const currency = groups.find((group) => group.prepaid)?.prepaid?.attributes?.unit_of_measurement || "EUR";
    const freshest = groups
      .map((group) => group.status?.attributes.azurirano || group.prepaid?.attributes.azurirano)
      .find(Boolean);
    const stale = hoursSince(freshest) > STALE_MINUTES / 60;

    const summary = total
      ? `${pluralBroj(groups.length)} · ukupno ${total} ${currency}`
      : groups.length
        ? pluralBroj(groups.length)
        : "nema podataka";

    const body = groups.length
      ? `<div class="grid">${groups.map((group, index) => this._tile(group, index)).join("")}</div>`
      : `<div class="skeleton"><div class="sk"></div><div class="sk"></div></div>
         <div class="empty">Čekam prvi dohvat… Ako potraje, provjeri Dnevnik → <b>moj_telekom</b>.</div>`;

    return `<style>${STYLES}</style><ha-card>
      <div class="brand">
        <ha-icon icon="mdi:cellphone-message"></ha-icon>
        <div class="brand-text">
          <span class="brand-title">${escapeHtml(this._config.title || DEFAULT_CONFIG.title)}</span>
          <span class="brand-sub">${escapeHtml(summary)}</span>
        </div>
        <span class="live${stale ? " stale" : ""}"><span class="pulse"></span>${stale ? "stari" : "uživo"}</span>
      </div>
      ${body}
    </ha-card>`;
  }

  /** Animirani brojač bonа (rAF) — poštuje prefers-reduced-motion. */
  _animateCounts() {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    for (const node of this.shadowRoot.querySelectorAll(".value[data-count]")) {
      const raw = node.dataset.count;
      if (raw === "") continue;
      const target = Number(raw);
      if (!Number.isFinite(target)) continue;
      const key = node.closest("article")?.querySelector(".who")?.textContent || String(target);
      const from = Number.isFinite(this._shown[key]) ? this._shown[key] : 0;
      this._shown[key] = target;
      if (reduce || from === target) continue;
      const start = performance.now();
      const duration = 650;
      // U Node-u (testovi) nema requestAnimationFrame — tada odmah prikaži konačnu vrijednost.
      const raf = typeof requestAnimationFrame === "function"
        ? (callback) => requestAnimationFrame(callback)
        : (callback) => callback(performance.now() + 1e9);
      const step = (now) => {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - (1 - progress) ** 3;
        const value = from + (target - from) * eased;
        node.textContent = fmtNumber(value) ?? node.textContent;
        if (progress < 1) raf(step);
        else node.textContent = fmtNumber(target) ?? node.textContent;
      };
      raf(step);
    }
  }

  _render() {
    // DOM mijenjamo samo kad se sadržaj stvarno promijenio (HA šalje hass na svaku
    // promjenu stanja; bez ovoga bi hover/animacije titrale).
    const html = this._build();
    if (html !== this._lastHtml) {
      this._lastHtml = html;
      this.shadowRoot.innerHTML = html;
      this._animateCounts();
    }
  }
}

const existing = customElements.get("moj-telekom-card");
if (existing) {
  // Najčešće znači da je negdje ostala stara kopija (npr. /local/moj-telekom-card.js
  // dodan kao Lovelace resurs) — prva registracija pobjedi, pa se vidi stari izgled.
  console.warn(
    "[Moj Telekom] kartica je već registrirana — vjerojatno postoji stara kopija kao " +
    "Lovelace resurs (Postavke → Dashboards → Resources). Obriši je i osvježi stranicu.",
    existing,
  );
} else {
  customElements.define("moj-telekom-card", MojTelekomCard);
}

// Da se kartica pojavi u izborniku kartica i bude dostupna za testiranje u konzoli.
window.customCards = window.customCards || [];
window.customCards.push({
  type: "moj-telekom-card",
  name: "Moj Telekom",
  description: "Bon, valjanost, promet, opcije i status za sve brojeve — s animacijama.",
  preview: false,
});
window.MojTelekomCard = MojTelekomCard;
// Izloženo i za testove (tests/card_check.mjs) i za brzu provjeru u konzoli browsera.
window.MojTelekomCard.groupNumbers = groupNumbers;
window.MojTelekomCard.fmtDate = fmtDate;
window.MojTelekomCard.fmtNumber = fmtNumber;
window.MojTelekomCard.fmtMsisdn = fmtMsisdn;
window.MojTelekomCard.relTime = relTime;
window.MojTelekomCard.pluralBroj = pluralBroj;
window.MojTelekomCard.normalizeMsisdn = normalizeMsisdn;
window.MojTelekomCard.daysLeft = daysLeft;
window.MojTelekomCard.daysLabel = daysLabel;
window.MojTelekomCard.version = MOJ_TELEKOM_VERSION;
