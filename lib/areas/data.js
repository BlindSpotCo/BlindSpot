// lib/areas/data.js
//
// One list of every area BlindSpot has neighbourhood data for, with a
// name-based URL for each. Used by the /areas pages and the sitemap.
//
// The rule: a page exists ONLY for a name we actually have data for.
// Anything else 404s (dynamicParams = false on the route), so we never
// publish an empty page for an area we don't cover.
//
// Source files are the same ones lib/neighbourhood-report/getReportData.js
// reads: data/aslivastu/nqi_scores.json + PIN_META + AREA_COORDS.
//
// Chandigarh: one pincode covers several sectors, and people search
// "Sector 22 Chandigarh", not "Sectors 21-22, 32-35". So a pincode with a
// `sectors` list becomes one page per sector, each showing that pincode's
// scores (same as /neighbourhood-report/<pin>?sector=N already does).

import fs from 'node:fs';
import path from 'node:path';
import { PIN_META } from '@/lib/aslivastu/pinMeta';
import { AREA_COORDS } from '@/lib/aslivastu/areaCoords';

export const FACTORS = ['crime', 'water', 'power', 'air', 'schools', 'roads', 'sewerage', 'infrastructure'];

// Plain labels for these pages. Same names as FACTOR_LABELS in
// lib/property-score/ui.js, kept here so this server-only code doesn't
// pull in that file's React bits.
export const FACTOR_NAMES = {
  crime: 'Safety',
  water: 'Water Supply',
  power: 'Power',
  air: 'Air Quality',
  schools: 'Schools',
  roads: 'Roads',
  sewerage: 'Drainage & Sewerage',
  infrastructure: 'Infrastructure',
};

// City value in nqi_scores.json -> URL slug and the name people search.
export const CITIES = {
  'Bangalore': { slug: 'bangalore', label: 'Bangalore', also: 'Bengaluru' },
  'Hyderabad': { slug: 'hyderabad', label: 'Hyderabad' },
  'Mumbai': { slug: 'mumbai', label: 'Mumbai' },
  'Delhi NCR': { slug: 'delhi-ncr', label: 'Delhi NCR' },
  'Chennai': { slug: 'chennai', label: 'Chennai' },
  'Kolkata': { slug: 'kolkata', label: 'Kolkata' },
  'Ahmedabad': { slug: 'ahmedabad', label: 'Ahmedabad' },
  'Chandigarh': { slug: 'chandigarh', label: 'Chandigarh' },
};

export function slugify(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function haversineKm([lat1, lon1], [lat2, lon2]) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

let cache = null;

// Returns { areas, byCity } -- built once per server process.
export function loadAreas() {
  if (cache) return cache;

  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'aslivastu', 'nqi_scores.json'), 'utf8')
  );

  const areas = [];
  for (const r of raw) {
    const city = CITIES[r.city];
    if (!city) continue; // a city with no entry above gets no pages yet
    const meta = PIN_META[r.pin_code] || {};
    const coords = AREA_COORDS[r.pin_code] || null;
    const base = {
      pin: r.pin_code,
      city: r.city,
      citySlug: city.slug,
      cityLabel: city.label,
      district: meta.area || null,
      aliases: meta.aliases || [],
      coords,
      overall: r.nqi_composite,
      scores: r.scores || {},
      scoredAt: r.scored_at || null,
      schoolsCount: r.schools_count ?? null,
      dimensionsScored: r.dimensions_scored ?? null,
    };

    if (Array.isArray(meta.sectors) && meta.sectors.length) {
      for (const n of meta.sectors) {
        areas.push({ ...base, name: `Sector ${n}`, sector: n, groupName: meta.name || null });
      }
    } else {
      areas.push({ ...base, name: meta.name || r.pin_code, sector: null, groupName: null });
    }
  }

  // Name-based slugs, unique within a city. If two pincodes share a name
  // (e.g. two "Anekal" pincodes), the second one gets its pincode added.
  const seen = new Set();
  for (const a of areas) {
    let slug = slugify(a.name) || a.pin;
    if (seen.has(`${a.citySlug}/${slug}`)) slug = `${slug}-${a.pin}`;
    seen.add(`${a.citySlug}/${slug}`);
    a.slug = slug;
    a.href = `/areas/${a.citySlug}/${slug}`;
    a.reportHref = `/neighbourhood-report/${a.pin}${a.sector != null ? `?sector=${a.sector}` : ''}`;
  }

  const byCity = {};
  for (const a of areas) (byCity[a.citySlug] ||= []).push(a);

  // Rank of each factor inside its city (1 = highest score in that city).
  for (const list of Object.values(byCity)) {
    // Count each pincode once, so a pincode split into 5 sectors doesn't
    // take up 5 places in the ranking.
    const uniq = [...new Map(list.map((a) => [a.pin, a])).values()];
    for (const f of [...FACTORS, 'overall']) {
      const vals = uniq
        .map((a) => (f === 'overall' ? a.overall : a.scores[f]))
        .filter((v) => v != null)
        .sort((x, y) => y - x);
      const distinct = new Set(vals).size;
      for (const a of list) {
        const v = f === 'overall' ? a.overall : a.scores[f];
        // tied: how many areas (incl. this one) have exactly this score.
        // Many factors come from zone- or city-level records, so a lot of
        // areas share one value -- "#1 of 70" would be misleading then.
        (a.ranks ||= {})[f] = v == null ? null : {
          rank: vals.indexOf(v) + 1,
          of: vals.length,
          tied: vals.filter((x) => x === v).length,
          citywide: distinct === 1,
        };
      }
    }
  }

  cache = { areas, byCity };
  return cache;
}

export function getCity(citySlug) {
  const entry = Object.entries(CITIES).find(([, c]) => c.slug === citySlug);
  if (!entry) return null;
  const { byCity } = loadAreas();
  return { key: entry[0], ...entry[1], areas: byCity[citySlug] || [] };
}

export function getArea(citySlug, slug) {
  const { byCity } = loadAreas();
  return (byCity[citySlug] || []).find((a) => a.slug === slug) || null;
}

// Closest other areas in the same city (by pincode centre). Skips other
// sectors of the same pincode since they'd show identical scores.
export function nearbyAreas(area, count = 6) {
  if (!area.coords) return [];
  const { byCity } = loadAreas();
  return (byCity[area.citySlug] || [])
    .filter((a) => a.pin !== area.pin && a.coords)
    .map((a) => ({ ...a, km: haversineKm(area.coords, a.coords) }))
    .sort((x, y) => x.km - y.km)
    .slice(0, count);
}

export function formatDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Plain text for where a score sits in its city, honest about ties.
export function rankText(r, cityLabel) {
  if (!r) return null;
  if (r.citywide) return `Same for every ${cityLabel} area (city-level data)`;
  if (r.tied > 1) return `#${r.rank} of ${r.of} in ${cityLabel}, shared with ${r.tied - 1} other area${r.tied - 1 === 1 ? '' : 's'}`;
  return `#${r.rank} of ${r.of} in ${cityLabel}`;
}
