import fs from 'node:fs';
import path from 'node:path';
import { loadAreas, CITIES } from '@/lib/areas/data';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.blindspot.properties';

export default function sitemap() {
  const staticRoutes = [
    { url: `${SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/floor-plan-analysis`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/pricing`, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/about`, changeFrequency: 'yearly', priority: 0.4 },
    { url: `${SITE_URL}/contact`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${SITE_URL}/refunds`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${SITE_URL}/shipping`, changeFrequency: 'yearly', priority: 0.1 },
    { url: `${SITE_URL}/terms`, changeFrequency: 'yearly', priority: 0.2 },
  ].map((r) => ({ ...r, lastModified: new Date() }));

  // One entry per real scored locality (see lib/neighbourhood-report/getReportData.js
  // for the same data source) -- these are genuinely unique, content-rich pages
  // (crime/air/schools/price scores per pincode), exactly what's worth indexing
  // individually rather than leaving undiscoverable behind a search box.
  let localityRoutes = [];
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'data/aslivastu/nqi_scores.json'),
      'utf-8'
    );
    const scores = JSON.parse(raw);
    localityRoutes = scores.map((r) => ({
      url: `${SITE_URL}/neighbourhood-report/${r.pin_code}`,
      // Each record carries when it was actually scored. Stamping every URL
      // with the build time told crawlers all 309 localities changed on
      // every deploy, which gets the signal discounted.
      lastModified: r.scored_at ? new Date(r.scored_at) : new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    }));
  } catch {
    // Falls back to static routes only if the data file ever moves/changes shape.
  }

  // Name-based area pages (/areas/<city>/<area>) -- one per area we have
  // data for, so a search for that area's name can land on BlindSpot.
  let areaRoutes = [];
  try {
    const { areas } = loadAreas();
    areaRoutes = [
      { url: `${SITE_URL}/areas`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.7 },
      ...Object.values(CITIES).map((c) => ({
        url: `${SITE_URL}/areas/${c.slug}`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.7,
      })),
      ...areas.map((a) => ({
        url: `${SITE_URL}${a.href}`,
        lastModified: a.scoredAt ? new Date(a.scoredAt) : new Date(),
        changeFrequency: 'monthly',
        priority: 0.6,
      })),
    ];
  } catch {
    // Same fallback as above: static routes still ship if the data moves.
  }

  return [...staticRoutes, ...localityRoutes, ...areaRoutes];
}
