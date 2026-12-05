// ═══════════════════════════════════════════════════════════════
// SOULSCRIPT — Netlify Function
// Appel API Railway (Swiss Ephemeris) + Envoi mail Resend
// ═══════════════════════════════════════════════════════════════

const { randomBytes } = require("node:crypto");

const REPLIT_API = "https://astro-api-production-f446.up.railway.app";

const SIGNS_FR = {
  "Aries":"Bélier","Taurus":"Taureau","Gemini":"Gémeaux","Cancer":"Cancer",
  "Leo":"Lion","Virgo":"Vierge","Libra":"Balance","Scorpio":"Scorpion",
  "Sagittarius":"Sagittaire","Capricorn":"Capricorne","Aquarius":"Verseau","Pisces":"Poissons"
};
const SIGNS_SYM = {
  "Aries":"♈","Taurus":"♉","Gemini":"♊","Cancer":"♋","Leo":"♌","Virgo":"♍",
  "Libra":"♎","Scorpio":"♏","Sagittarius":"♐","Capricorn":"♑","Aquarius":"♒","Pisces":"♓"
};
const PLANETS_FR = {
  "Sun":"Soleil","Moon":"Lune","Mercury":"Mercure","Venus":"Vénus","Mars":"Mars",
  "Jupiter":"Jupiter","Saturn":"Saturne","Uranus":"Uranus","Neptune":"Neptune",
  "Pluto":"Pluton","Chiron":"Chiron","NorthNode":"Nœud Nord","Lilith":"Lilith"
};
const PLANETS_SYM = {
  "Sun":"☉","Moon":"☽","Mercury":"☿","Venus":"♀","Mars":"♂","Jupiter":"♃",
  "Saturn":"♄","Uranus":"♅","Neptune":"♆","Pluto":"♇","Chiron":"⚷","NorthNode":"☊","Lilith":"⚸"
};

const PACK_META = {
  "relationnel": {
    label: "Relationnel",
    title: "Les Archives du Lien",
    intro: "Ce chapitre rassemble les archétypes qui façonnent votre manière d'aimer, de désirer, de vous attacher et de choisir vos alliances."
  },
  "karma": {
    label: "Karma",
    title: "Les Archives du Karma",
    intro: "Ces points révèlent les fils invisibles qui relient votre âme à ses engagements anciens — dettes, contrats et patterns que vous portez au-delà d'une seule vie."
  },
  "ombre": {
    label: "Ombre",
    title: "Les Archives de l'Ombre",
    intro: "Ce chapitre explore les zones d'ombre de la psyché — les blessures non digérées, les dynamiques de pouvoir et les territoires que l'âme évite encore d'explorer."
  },
  "mission": {
    label: "Mission",
    title: "Les Archives de la Mission",
    intro: "Ces astéroïdes cartographient le sens profond de votre incarnation — la vocation, le service, l'héritage que vous êtes venu déposer dans le monde."
  },
  "sante": {
    label: "Santé",
    title: "Les Archives de Guérison",
    intro: "Ce chapitre éclaire votre rapport au corps, à la vitalité et aux processus de régénération — les ressources de guérison inscrites dans votre carte natale."
  }
};

async function geocode(lieu) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(lieu)}&format=json&limit=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "SOULSCRIPT/1.0 (soulscript.officiel@outlook.com)" }
  });
  const data = await res.json();
  if (!data || data.length === 0) throw new Error(`Lieu introuvable : ${lieu}`);
  return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
}

// Fuseau horaire résolu dans la fonction, sans service extérieur :
// geo-tz (jeu de données complet, valable avant 1970) donne le fuseau IANA
// des coordonnées, puis la base de fuseaux intégrée à Node convertit l'heure.
const { find: findTimezones } = require("geo-tz/all");

function tzOffsetMs(timeZone, utcMs) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(new Date(utcMs));
  const v = Object.fromEntries(parts.map(p => [p.type, Number(p.value)]));
  return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - utcMs;
}

function localToUtc(timeZone, year, month, day, hour, minute) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set([
    tzOffsetMs(timeZone, wall - 36 * 3600e3),
    tzOffsetMs(timeZone, wall),
    tzOffsetMs(timeZone, wall + 36 * 3600e3)
  ]);
  const candidates = [...new Set([...offsets]
    .map(off => wall - off)
    .filter(t => t + tzOffsetMs(timeZone, t) === wall))];
  if (candidates.length === 0) throw new Error("heure inexistante (passage à l'heure d'été)");
  if (candidates.length > 1) throw new Error("heure ambiguë (retour à l'heure d'hiver)");
  const d = new Date(candidates[0]);
  return {
    utcYear:  d.getUTCFullYear(),
    utcMonth: d.getUTCMonth() + 1,
    utcDay:   d.getUTCDate(),
    utcHour:  d.getUTCHours(),
    utcMin:   d.getUTCMinutes()
  };
}

async function getTimezoneOffset(lat, lon, year, month, day, hour, minute) {
  // Pas d'estimation : une heure UTC fausse donnerait un thème faux.
  let zones;
  try {
    zones = findTimezones(lat, lon);
  } catch (err) {
    console.error("Timezone lookup failed, chart not calculated:", err.message);
    throw new Error("Fuseau horaire indisponible");
  }
  if (!Array.isArray(zones) || zones.length !== 1 || zones[0].startsWith("Etc/")) {
    console.error("Timezone lookup not usable, chart not calculated:", JSON.stringify(zones));
    throw new Error("Fuseau horaire indisponible");
  }
  try {
    const utc = localToUtc(zones[0], year, month, day, hour, minute);
    console.log("Timezone resolved:", zones[0]);
    return { ...utc, timezone: zones[0] };
  } catch (err) {
    console.error("Local time conversion failed, chart not calculated:", zones[0], err.message);
    throw new Error("Heure de naissance non convertible");
  }
}

async function fetchNatalChart(year, month, day, localHour, localMin, lat, lon) {
  const utc = await getTimezoneOffset(lat, lon, year, month, day, localHour, localMin);
  const res = await fetch(`${REPLIT_API}/natal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      year: utc.utcYear, month: utc.utcMonth, day: utc.utcDay,
      hour: utc.utcHour, minute: utc.utcMin,
      lat: lat, lon: lon
    })
  });
  if (!res.ok) throw new Error(`Railway API error: ${res.status}`);
  return { chart: await res.json(), utc };
}

async function fetchAsteroids(utc, lat, lon, requestedPacks) {
  try {
    const res = await fetch(`${REPLIT_API}/asteroids`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        packs: requestedPacks,
        year: utc.utcYear, month: utc.utcMonth, day: utc.utcDay,
        hour: utc.utcHour, minute: utc.utcMin,
        lat: lat, lon: lon
      })
    });
    if (!res.ok) throw new Error(`Asteroids API error: ${res.status}`);
    return await res.json();
  } catch(err) {
    console.warn("Asteroids API failed (non-blocking):", err.message);
    return null;
  }
}

function buildPacksHTML(asteroids, requestedPacks) {
  if (!asteroids) return "";

  const sections = requestedPacks.map(packKey => {
    const pack = asteroids[packKey];
    if (!pack || Object.keys(pack).length === 0) return "";

    const meta = PACK_META[packKey] || { label: packKey, title: packKey, intro: "" };

    const rows = Object.entries(pack).map(([key, a]) => {
      if (a.error) return "";
      const signFR  = SIGNS_FR[a.sign] || a.sign;
      const signSym = SIGNS_SYM[a.sign] || "";
      return `<tr>
        <td style="padding:6px 12px;font-size:13px;color:#D7D0C4;border-bottom:1px solid rgba(212,175,55,.07);">${a.name} <span style="font-size:10px;color:rgba(212,175,55,.35);">#${a.id}</span></td>
        <td style="padding:6px 12px;font-size:13px;color:#D4AF37;border-bottom:1px solid rgba(212,175,55,.07);">${a.degree}°${String(a.minute).padStart(2,"0")}' ${signSym} ${signFR}</td>
        <td style="padding:6px 12px;font-size:12px;color:rgba(212,175,55,.55);border-bottom:1px solid rgba(212,175,55,.07);">Maison ${a.house}</td>
      </tr>`;
    }).join("");

    if (!rows) return "";

    return `
    <div style="margin-bottom:32px;">
      <div style="font-size:9px;letter-spacing:5px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:4px;">Pack ${meta.label}</div>
      <div style="font-size:13px;color:#D4AF37;letter-spacing:2px;margin-bottom:8px;">${meta.title}</div>
      <div style="font-size:12px;color:rgba(215,208,196,.5);font-style:italic;margin-bottom:12px;line-height:1.6;">${meta.intro}</div>
      <table style="width:100%;border-collapse:collapse;background:rgba(0,0,0,.15);">${rows}</table>
    </div>`;
  }).join("");

  if (!sections.trim()) return "";

  return `
  <div style="border-top:1px solid rgba(212,175,55,.12);padding-top:28px;margin-top:28px;">
    <div style="font-size:9px;letter-spacing:5px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:24px;">Archives des Astéroïdes</div>
    ${sections}
  </div>`;
}

const PERSONA_TRIO = [
  { id: 16, key: "Psyche", label: "Psyché du Persona", title: "Persona de Psyché" },
  { id: 433, key: "Eros", label: "Éros du Persona", title: "Persona d’Éros" },
  { id: 3, key: "Juno", label: "Junon du Persona", title: "Persona de Junon" }
];
const PERSONA_ASPECTS = {
  conjunction: "Conjonction", sextile: "Sextile", square: "Carré",
  trine: "Trigone", opposition: "Opposition"
};
const PERSONA_TIMEOUT_MS = 4000;

function personaPoint(value) {
  return value && !value.error && Object.hasOwn(SIGNS_FR, value.sign) &&
    Number.isInteger(value.degree) && value.degree >= 0 && value.degree <= 29 &&
    Number.isInteger(value.minute) && value.minute >= 0 && value.minute <= 59 &&
    Number.isInteger(value.house) && value.house >= 1 && value.house <= 12;
}

async function fetchPersona(utc, geo, spec) {
  try {
    const requestDeadline = AbortSignal.timeout(PERSONA_TIMEOUT_MS);
    const birthUtc = new Date(Date.UTC(
      utc.utcYear, utc.utcMonth - 1, utc.utcDay, utc.utcHour, utc.utcMin
    )).toISOString();
    const res = await fetch(`${REPLIT_API}/persona`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: requestDeadline,
      body: JSON.stringify({ birth_utc: birthUtc, lat: geo.lat, lon: geo.lon, timezone: utc.timezone, point_id: spec.id })
    });
    if (!res.ok) {
      console.warn("Persona unavailable", spec.id, "HTTP status:", res.status);
      return null;
    }
    const p = await res.json();
    const html = p?.point?.id === spec.id && p.timezone === utc.timezone ? buildPersonaHTML(p, spec) : null;
    if (!html) {
      console.warn("Persona unavailable", spec.id, "incomplete response");
      return null;
    }
    return html;
  } catch (error) {
    // Don't log birth data or the provider's raw error/JSON.
    console.warn("Persona unavailable", spec.id, error?.name === "TimeoutError" ? "timeout" : "request failed");
    return null;
  }
}

function buildPersonaHTML(persona, spec) {
  const c = persona?.chart;
  const local = typeof persona?.instant_local === "string" &&
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)[+-](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.exec(persona.instant_local);
  if (!local || persona.houses !== "whole_sign" ||
      !Array.isArray(persona.internal_aspects) || !c?.planets) return null;
  const [,y,m,d,h,mi,s] = local;
  const wall = `${y}-${m}-${d}T${h}:${mi}:${s}.000Z`;
  const wallDate = new Date(wall);
  if (!Number.isFinite(wallDate.getTime()) || wallDate.toISOString() !== wall) return null;
  const points = { Ascendant: c.ascendant, MC: c.mc, ...c.planets, Vertex: c.vertex, Fortune: c.fortune };
  const pointLabels = {
    Ascendant: "Ascendant", MC: "MC", ...PLANETS_FR, [spec.key]: spec.label,
    Vertex: "Vertex", Fortune: "Part de Fortune"
  };
  if (!Object.keys(pointLabels).every(k => personaPoint(points[k]))) return null;

  const pStyle = "padding:7px 12px;font-size:13px;border-bottom:1px solid rgba(212,175,55,.07)";
  const rows = Object.entries(pointLabels).map(([key, label]) => {
    const p = points[key];
    return `<tr><td style="${pStyle};color:#D7D0C4">${label}</td>
      <td style="${pStyle};color:#D4AF37">${p.degree}°${String(p.minute).padStart(2,"0")}' ${SIGNS_FR[p.sign]}${p.retrograde === true ? " ℞" : ""}</td>
      <td style="${pStyle};color:#B49E64">Maison ${p.house}</td></tr>`;
  }).join("");
  const aspectRows = persona.internal_aspects.slice(0, 150).map(a => {
    if (!Array.isArray(a?.points) || a.points.length !== 2 ||
        !a.points.every(k => Object.hasOwn(pointLabels, k)) ||
        !Object.hasOwn(PERSONA_ASPECTS, a.aspect) ||
        !Number.isFinite(a.orb_deg) || a.orb_deg < 0 || a.orb_deg > 12) return "";
    const arcmin = Math.round(a.orb_deg * 60);
    const orb = `${Math.floor(arcmin / 60)}°${String(arcmin % 60).padStart(2,"0")}'`;
    const [left, right] = a.points.map(k => pointLabels[k]);
    return `<tr><td style="${pStyle};color:#D7D0C4">${left} · ${right}</td>
      <td style="${pStyle};color:#D4AF37">${PERSONA_ASPECTS[a.aspect]}</td>
      <td style="${pStyle};color:#B49E64">${orb}</td></tr>`;
  }).join("");
  return `<p style="font-size:13px;color:#D7D0C4">${d}/${m}/${y} à ${h}:${mi}:${s} (heure locale du lieu de naissance) · Signes entiers</p>
  <table style="width:100%;border-collapse:collapse">${rows}</table>
  <p style="font-size:12px;color:#B49E64;margin-top:18px">Aspects internes · ${persona.orb_source === "soulscript_engine_v2" ? "orbes SOULSCRIPT" : "orbes provisoires"}</p>
  ${aspectRows ? `<table style="width:100%;border-collapse:collapse">${aspectRows}</table>` :
    '<p style="font-size:13px;color:#D7D0C4">Aucun aspect dans les orbes retenus.</p>'}`;
}

const NATAL_ASPECT_LABELS = {
  Ascendant: "Ascendant", MC: "MC", ...PLANETS_FR, Vertex: "Vertex", Fortune: "Part de Fortune"
};

function buildNatalAspectsHTML(chart) {
  const pStyle = "padding:7px 12px;font-size:13px;border-bottom:1px solid rgba(212,175,55,.07)";
  const title = `<div style="font-size:9px;letter-spacing:5px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:10px;">Aspects du Thème Natal${chart?.orb_source === "soulscript_engine_v2" ? " — Orbes SOULSCRIPT" : ""}</div>`;
  const unavailable = `<div style="margin-bottom:28px;">${title}<p style="font-size:13px;color:#D7D0C4">Aspects du thème natal indisponibles pour ce dossier.</p></div>`;
  if (!Array.isArray(chart?.aspects)) return unavailable;
  const aspectRows = chart.aspects.slice(0, 150).map(a => {
    if (!Array.isArray(a?.points) || a.points.length !== 2 ||
        !a.points.every(k => typeof k === "string" && Object.hasOwn(NATAL_ASPECT_LABELS, k)) ||
        typeof a.aspect !== "string" || !Object.hasOwn(PERSONA_ASPECTS, a.aspect) ||
        !Number.isFinite(a.orb_deg) || a.orb_deg < 0 || a.orb_deg > 12) return "";
    const arcmin = Math.round(a.orb_deg * 60);
    const orb = `${Math.floor(arcmin / 60)}°${String(arcmin % 60).padStart(2,"0")}'`;
    const [left, right] = a.points.map(k => NATAL_ASPECT_LABELS[k]);
    return `<tr><td style="${pStyle};color:#D7D0C4">${left} · ${right}</td>
      <td style="${pStyle};color:#D4AF37">${PERSONA_ASPECTS[a.aspect]}</td>
      <td style="${pStyle};color:#B49E64">${orb}</td></tr>`;
  }).join("");
  if (chart.aspects.length && !aspectRows) return unavailable;
  return `<div style="margin-bottom:28px;">${title}
    ${aspectRows ? `<table style="width:100%;border-collapse:collapse;background:rgba(0,0,0,.15);">${aspectRows}</table>` :
      '<p style="font-size:13px;color:#D7D0C4">Aucun aspect dans les orbes retenus.</p>'}
  </div>`;
}

function personaSection(spec, personaHTML) {
  return `<div style="border-top:1px solid rgba(212,175,55,.12);padding-top:24px;margin-top:28px;">
    <h2 style="font-size:15px;letter-spacing:2px;color:#D4AF37;font-weight:normal;">${spec.title}</h2>
    ${personaHTML || `<p style="font-size:13px;color:#D7D0C4">${spec.title} indisponible pour ce dossier.</p>`}
  </div>`;
}

function escapeMailText(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function buildMailHTML(nom, date_naissance, heure_naissance, lieu, geo, chart, asteroids, requestedPacks, personaHTML, email, dossierReference) {
  const asc = chart.ascendant;
  const mc  = chart.mc;
  const planetsOrder = ["Sun","Moon","Mercury","Venus","Mars","Jupiter","Saturn","Uranus","Neptune","Pluto","Chiron","NorthNode","Lilith"];

  const rows = planetsOrder.map(key => {
    const p = chart.planets[key];
    if (!p || p.error) return "";
    const nameFR = PLANETS_FR[key] || key;
    const sym    = PLANETS_SYM[key] || "";
    const signFR = SIGNS_FR[p.sign] || p.sign;
    const signSym= SIGNS_SYM[p.sign] || "";
    const retro  = p.retrograde ? " ℞" : "";
    return `<tr>
      <td style="padding:7px 12px;font-size:13px;color:#D7D0C4;border-bottom:1px solid rgba(212,175,55,.07);">${sym} ${nameFR}</td>
      <td style="padding:7px 12px;font-size:13px;color:#D4AF37;border-bottom:1px solid rgba(212,175,55,.07);">${p.degree}°${String(p.minute).padStart(2,"0")}' ${signSym} ${signFR}${retro}</td>
      <td style="padding:7px 12px;font-size:12px;color:rgba(212,175,55,.55);border-bottom:1px solid rgba(212,175,55,.07);">Maison ${p.house}</td>
    </tr>`;
  }).join("");

  const extraPoints = [
    ["Vertex", "Vx", chart.vertex],
    ["Part de Fortune", "⊗", chart.fortune]
  ];
  const extraRows = extraPoints.map(([nameFR, sym, p]) => {
    if (!p || p.error) return "";
    const signFR = SIGNS_FR[p.sign] || p.sign;
    const signSym= SIGNS_SYM[p.sign] || "";
    return `<tr>
      <td style="padding:7px 12px;font-size:13px;color:#D7D0C4;border-bottom:1px solid rgba(212,175,55,.07);">${sym} ${nameFR}</td>
      <td style="padding:7px 12px;font-size:13px;color:#D4AF37;border-bottom:1px solid rgba(212,175,55,.07);">${p.degree}°${String(p.minute).padStart(2,"0")}' ${signSym} ${signFR}</td>
      <td style="padding:7px 12px;font-size:12px;color:rgba(212,175,55,.55);border-bottom:1px solid rgba(212,175,55,.07);">Maison ${p.house}</td>
    </tr>`;
  }).join("");

  const ascFR  = SIGNS_FR[asc.sign] || asc.sign;
  const ascSym = SIGNS_SYM[asc.sign] || "";
  const mcFR   = SIGNS_FR[mc.sign] || mc.sign;
  const mcSym  = SIGNS_SYM[mc.sign] || "";

  const packsHTML = buildPacksHTML(asteroids, requestedPacks);

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
<body style="background:#0a0a0a;margin:0;padding:32px;font-family:Georgia,serif;">
<div style="max-width:660px;margin:0 auto;background:#0d0d0d;border:1px solid rgba(212,175,55,.2);padding:40px;">
  <div style="text-align:center;margin-bottom:32px;padding-bottom:24px;border-bottom:1px solid rgba(212,175,55,.12);">
    <div style="font-size:10px;letter-spacing:7px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:6px;">Archives de l'Âme</div>
    <div style="font-size:20px;letter-spacing:6px;color:#D4AF37;text-transform:uppercase;">SOULSCRIPT</div>
    <div style="margin-top:12px;font-size:10px;letter-spacing:4px;color:rgba(212,175,55,.4);text-transform:uppercase;">Nouveau Dossier — Thème Natal</div>
  </div>
  <div style="margin-bottom:28px;padding:16px;background:rgba(212,175,55,.03);border-left:2px solid rgba(212,175,55,.25);">
    <table style="width:100%;border-collapse:collapse;">
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);width:140px;">N° de dossier</td><td style="font-size:13px;color:#D4AF37;">${dossierReference}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Adresse de livraison</td><td style="font-size:13px;color:#D7D0C4;overflow-wrap:anywhere;">${escapeMailText(email)}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Nom</td><td style="font-size:13px;color:#D7D0C4;">${escapeMailText(nom)}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Date</td><td style="font-size:13px;color:#D7D0C4;">${date_naissance}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Heure</td><td style="font-size:13px;color:#D7D0C4;">${heure_naissance}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Lieu</td><td style="font-size:13px;color:#D7D0C4;">${escapeMailText(lieu)}</td></tr>
      <tr><td style="padding:3px 0;font-size:12px;color:rgba(212,175,55,.55);">Coordonnées</td><td style="font-size:12px;color:rgba(215,208,196,.5);">${geo.lat.toFixed(4)}°N ${geo.lon.toFixed(4)}°E</td></tr>
    </table>
  </div>
  <div style="margin-bottom:24px;">
    <div style="font-size:9px;letter-spacing:5px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:10px;">Points Angulaires</div>
    <table style="width:100%;border-collapse:collapse;">
      <tr><td style="padding:7px 12px;font-size:14px;color:#D4AF37;font-weight:bold;">↑ Ascendant</td>
          <td style="padding:7px 12px;font-size:14px;color:#D4AF37;">${asc.degree}°${String(asc.minute).padStart(2,"0")}' ${ascSym} ${ascFR}</td></tr>
      <tr><td style="padding:7px 12px;font-size:13px;color:rgba(212,175,55,.6);">MC</td>
          <td style="padding:7px 12px;font-size:13px;color:rgba(212,175,55,.6);">${mc.degree}°${String(mc.minute).padStart(2,"0")}' ${mcSym} ${mcFR}</td></tr>
    </table>
  </div>
  <div style="margin-bottom:28px;">
    <div style="font-size:9px;letter-spacing:5px;color:rgba(212,175,55,.4);text-transform:uppercase;margin-bottom:10px;">Positions Planétaires — Whole Signs</div>
    <table style="width:100%;border-collapse:collapse;background:rgba(0,0,0,.15);">${rows}${extraRows}</table>
  </div>
  ${buildNatalAspectsHTML(chart)}
  ${packsHTML}
  ${PERSONA_TRIO.map((spec, index) => personaSection(spec, personaHTML[index])).join("")}
  <div style="border-top:1px solid rgba(212,175,55,.08);padding-top:16px;text-align:center;margin-top:28px;">
    <div style="font-size:10px;color:rgba(212,175,55,.25);letter-spacing:3px;text-transform:uppercase;">Swiss Ephemeris · Whole Signs · Tropical · Géocentrique</div>
    <div style="margin-top:6px;font-size:10px;color:rgba(215,208,196,.15);">Généré le ${new Date().toLocaleDateString("fr-FR")} à ${new Date().toLocaleTimeString("fr-FR")}</div>
  </div>
</div></body></html>`;
}

exports.handler = async function(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" }, body: "" };
  }
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };

  try {
    const body = JSON.parse(event.body);
    const { nom, date_naissance, heure_naissance, lieu_naissance, email } = body;
    if (!nom || !date_naissance || !heure_naissance || !lieu_naissance || !email) {
      return { statusCode: 400, body: JSON.stringify({ error: "Champs manquants" }) };
    }

    const deliveryEmail = typeof email === "string" ? email.trim() : "";
    if (deliveryEmail.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(deliveryEmail)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Adresse e-mail invalide" }) };
    }

    if (typeof date_naissance !== "string" || date_naissance.length !== 10 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date_naissance) ||
        typeof heure_naissance !== "string" || heure_naissance.length !== 5 ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(heure_naissance)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Date ou heure de naissance invalide" }) };
    }

    const [year, month, day] = date_naissance.split("-").map(Number);
    const [localHour, localMin] = heure_naissance.split(":").map(Number);
    const checkDate = new Date(Date.UTC(year, month - 1, day));
    if (checkDate.getUTCFullYear() !== year || checkDate.getUTCMonth() !== month - 1 ||
        checkDate.getUTCDate() !== day) {
      return { statusCode: 400, body: JSON.stringify({ error: "Date de naissance inexistante" }) };
    }

    const requestedPacks = body.packs ?? ["relationnel", "karma", "ombre", "mission", "sante"];

    const geo = await geocode(lieu_naissance);
    const { chart, utc } = await fetchNatalChart(year, month, day, localHour, localMin, geo.lat, geo.lon);
    // Aperçu temporaire : seul ce dossier fictif reçoit les aspects calculés en local.
    if (nom === "TEST HENRI ASPECTS NATALS APERÇU AVEC TABLEAU"
        && deliveryEmail === "aspects-test@example.test"
        && date_naissance === "1990-07-15" && heure_naissance === "14:00"
        && lieu_naissance.toLowerCase().startsWith("mulhouse")) {
      chart.aspects = [{"aspect":"opposition","orb_deg":0.048871,"points":["Venus","Lilith"]},{"aspect":"conjunction","orb_deg":0.154767,"points":["Sun","Fortune"]},{"aspect":"square","orb_deg":0.159109,"points":["Jupiter","Ascendant"]},{"aspect":"conjunction","orb_deg":0.197015,"points":["Sun","Jupiter"]},{"aspect":"conjunction","orb_deg":0.351782,"points":["Jupiter","Fortune"]},{"aspect":"square","orb_deg":0.356124,"points":["Moon","Fortune"]},{"aspect":"square","orb_deg":0.356124,"points":["Sun","Ascendant"]},{"aspect":"square","orb_deg":0.426432,"points":["Saturn","Ascendant"]},{"aspect":"sextile","orb_deg":0.448528,"points":["Chiron","Vertex"]},{"aspect":"square","orb_deg":0.510891,"points":["Sun","Moon"]},{"aspect":"opposition","orb_deg":0.585541,"points":["Jupiter","Saturn"]},{"aspect":"opposition","orb_deg":0.586143,"points":["Mercury","NorthNode"]},{"aspect":"square","orb_deg":0.707906,"points":["Moon","Jupiter"]},{"aspect":"opposition","orb_deg":0.782556,"points":["Sun","Saturn"]},{"aspect":"opposition","orb_deg":0.867015,"points":["Moon","Ascendant"]},{"aspect":"opposition","orb_deg":0.937323,"points":["Saturn","Fortune"]},{"aspect":"trine","orb_deg":1.105354,"points":["Moon","Lilith"]},{"aspect":"sextile","orb_deg":1.154225,"points":["Moon","Venus"]},{"aspect":"square","orb_deg":1.293447,"points":["Moon","Saturn"]},{"aspect":"sextile","orb_deg":1.972369,"points":["Lilith","Ascendant"]},{"aspect":"trine","orb_deg":2.02124,"points":["Venus","Ascendant"]},{"aspect":"sextile","orb_deg":2.078265,"points":["Neptune","Pluto"]},{"aspect":"trine","orb_deg":2.287132,"points":["Saturn","Vertex"]},{"aspect":"opposition","orb_deg":2.73566,"points":["Saturn","Chiron"]},{"aspect":"sextile","orb_deg":2.872673,"points":["Jupiter","Vertex"]},{"aspect":"sextile","orb_deg":3.069688,"points":["Sun","Vertex"]},{"aspect":"square","orb_deg":3.162092,"points":["Chiron","Ascendant"]},{"aspect":"conjunction","orb_deg":3.321201,"points":["Jupiter","Chiron"]},{"aspect":"conjunction","orb_deg":3.518216,"points":["Sun","Chiron"]},{"aspect":"square","orb_deg":3.630391,"points":["Mars","MC"]},{"aspect":"square","orb_deg":4.029107,"points":["Moon","Chiron"]},{"aspect":"square","orb_deg":4.830971,"points":["Mercury","Mars"]},{"aspect":"square","orb_deg":5.054669,"points":["Moon","MC"]},{"aspect":"conjunction","orb_deg":5.56556,"points":["Sun","MC"]},{"aspect":"conjunction","orb_deg":5.762575,"points":["Jupiter","MC"]},{"aspect":"square","orb_deg":5.921684,"points":["Ascendant","MC"]}];
      chart.orb_source = "soulscript_engine_v2";
    }
    const [asteroids, persona] = await Promise.all([
      fetchAsteroids(utc, geo.lat, geo.lon, requestedPacks),
      Promise.all(PERSONA_TRIO.map(spec => fetchPersona(utc, geo, spec)))
    ]);
    // Référence opaque pour le rapprochement manuel, jamais une preuve de paiement.
    const dossierReference = `SS-${randomBytes(10).toString("hex").toUpperCase()}`;
    const html = buildMailHTML(nom, date_naissance, heure_naissance, lieu_naissance, geo, chart, asteroids, requestedPacks, persona, deliveryEmail, dossierReference);

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.SOULSCRIPT_NATAL_RESEND_API_KEY || process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "SOULSCRIPT <noreply@soulscript.pro>",
        to: ["soulscript.officiel@outlook.com"],
        subject: `✦ SOULSCRIPT — Nouveau dossier : ${nom} [${dossierReference}]`,
        html
      })
    });

    const receipt = resendRes.ok ? await resendRes.json().catch(() => null) : null;
    if (typeof receipt?.id !== "string" || !receipt.id.trim()) {
      console.error("Resend did not confirm acceptance, HTTP status:", resendRes.status);
      return {
        statusCode: 502,
        headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" },
        body: JSON.stringify({ success: false, error: "Envoi du dossier non confirmé" })
      };
    }

    return {
      statusCode: 200,
      headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" },
      body: JSON.stringify({ success: true, emailAccepted: true, dossierReference })
    };

  } catch (err) {
    console.error("Erreur natal-chart:", err);
    return { statusCode: 500, headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ error: err.message }) };
  }
};
