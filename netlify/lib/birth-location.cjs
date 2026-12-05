async function geocode(lieu, signal) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(lieu)}&format=json&limit=1`;
  const res = await fetch(url, {
    signal,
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

async function getTimezoneOffset(lat, lon, year, month, day, hour, minute, logger = console) {
  // Pas d'estimation : une heure UTC fausse donnerait un thème faux.
  let zones;
  try {
    zones = findTimezones(lat, lon);
  } catch (err) {
    logger.error("Timezone lookup failed, chart not calculated:", err.message);
    throw new Error("Fuseau horaire indisponible");
  }
  if (!Array.isArray(zones) || zones.length !== 1 || zones[0].startsWith("Etc/")) {
    logger.error("Timezone lookup not usable, chart not calculated:", JSON.stringify(zones));
    throw new Error("Fuseau horaire indisponible");
  }
  try {
    const utc = localToUtc(zones[0], year, month, day, hour, minute);
    logger.log("Timezone resolved:", zones[0]);
    return { ...utc, timezone: zones[0] };
  } catch (err) {
    logger.error("Local time conversion failed, chart not calculated:", zones[0], err.message);
    throw new Error("Heure de naissance non convertible");
  }
}

module.exports = { geocode, getTimezoneOffset };
