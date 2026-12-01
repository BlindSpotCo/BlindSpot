// app/areas/[city]/[area]/page.js
//
// THE TEMPLATE: one page per area we have neighbourhood data for, at a
// name-based URL (/areas/bangalore/koramangala) so a Google search for that
// area's name can land here. Built for every area at build time; any name we
// don't have data for is a 404 (dynamicParams = false), never an empty page.
//
// What's free here: the overall score, the 8 factor scores and where each
// sits in the city. The full area report (sources, readings, prices) and the
// flat check are one click away.
//
// Copy rules: plain words, numbers only, no judgement words about an area
// ("weak", "poor", "avoid"...). We say what the score is and how it ranks.

import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  loadAreas, getArea, nearbyAreas, FACTORS, FACTOR_NAMES, formatDate, rankText,
} from '@/lib/areas/data';

export const dynamicParams = false;

export function generateStaticParams() {
  return loadAreas().areas.map((a) => ({ city: a.citySlug, area: a.slug }));
}

function barColor(v) {
  if (v == null) return 'var(--text-dim)';
  if (v >= 75) return '#5C6B00';
  if (v >= 60) return '#B3B232';
  if (v >= 40) return '#F4AE42';
  return '#8F0000';
}

// A few plain sentences written from this area's own numbers, so every page
// says something specific about its area (not just the name swapped in).
function summaryLines(a) {
  const scored = FACTORS.filter((f) => a.scores[f] != null && !a.ranks[f]?.citywide)
    .map((f) => ({ f, v: a.scores[f], r: a.ranks[f] }));
  if (!scored.length) return [];
  const sorted = [...scored].sort((x, y) => y.v - x.v);
  const top = sorted.slice(0, 2);
  const low = sorted.slice(-2).reverse();
  const lines = [];
  const city = a.cityLabel;
  const o = a.ranks.overall;

  if (o) {
    lines.push(
      `${a.name} has an overall neighbourhood score of ${a.overall}/100` +
      (o.tied > 1
        ? `, the same as ${o.tied - 1} other ${city} area${o.tied - 1 === 1 ? '' : 's'} BlindSpot covers.`
        : `. That ranks ${o.rank} out of the ${o.of} ${city} areas BlindSpot covers.`)
    );
  }
  lines.push(
    `Its highest scores are ${top.map((t) => `${FACTOR_NAMES[t.f]} (${t.v})`).join(' and ')}. ` +
    `Its lowest are ${low.map((t) => `${FACTOR_NAMES[t.f]} (${t.v})`).join(' and ')}.`
  );
  // Only claim "top 5" when it really is a small group, not a 40-way tie.
  const firsts = scored.filter((t) => t.r && t.r.rank <= 5 && t.r.tied <= 5).map((t) => FACTOR_NAMES[t.f]);
  if (firsts.length) {
    lines.push(`It is in the top 5 in ${city} for ${firsts.join(', ')}.`);
  }
  if (a.schoolsCount) {
    lines.push(`We found ${a.schoolsCount} schools listed in this pincode.`);
  }
  return lines;
}

export async function generateMetadata({ params }) {
  const { city, area } = await params;
  const a = getArea(city, area);
  if (!a) return {};
  const title = `${a.name}, ${a.cityLabel}: water, power, safety, schools and air scores`;
  const description =
    `Neighbourhood scores for ${a.name}, ${a.cityLabel} (${a.pin}): overall ${a.overall}/100. ` +
    `Water supply, power, safety, air quality, schools, roads and drainage, from government and public records. Check before you buy or rent.`;
  return {
    title,
    description,
    alternates: { canonical: a.href },
    openGraph: { title: `${title} | BlindSpot`, description, type: 'article', url: a.href },
    twitter: { title: `${title} | BlindSpot`, description },
  };
}

export default async function AreaPage({ params }) {
  const { city, area } = await params;
  const a = getArea(city, area);
  if (!a) notFound();

  const near = nearbyAreas(a, 6);
  const lines = summaryLines(a);
  const updated = formatDate(a.scoredAt);
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.blindspot.properties';

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Areas', item: `${site}/areas` },
      { '@type': 'ListItem', position: 2, name: a.cityLabel, item: `${site}/areas/${a.citySlug}` },
      { '@type': 'ListItem', position: 3, name: a.name, item: `${site}${a.href}` },
    ],
  };

  return (
    <article>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} />

      <nav className="ar-crumbs" aria-label="Breadcrumb">
        <Link href="/areas">Areas</Link><span>/</span>
        <Link href={`/areas/${a.citySlug}`}>{a.cityLabel}</Link><span>/</span>
        {a.name}
      </nav>

      <p className="ar-eyebrow">Neighbourhood · {a.cityLabel} · PIN {a.pin}</p>
      <h1>{a.name}, {a.cityLabel}</h1>
      <p className="ar-lead">
        What government and public records say about living in {a.name}
        {a.district ? ` (${a.district})` : ''}: water, power, safety, air, schools, roads and drainage.
      </p>
      {(a.aliases.length > 0 || a.groupName) && (
        <p className="ar-aka">
          {a.groupName ? `Scored together with: ${a.groupName}. ` : ''}
          {a.aliases.length > 0 ? `Also covers: ${a.aliases.join(', ')}.` : ''}
        </p>
      )}

      <div className="ar-hero">
        <div className="ar-box">
          <p className="ar-label">Overall score</p>
          <div className="ar-big" style={{ color: barColor(a.overall) }}>
            {a.overall}<small>/100</small>
          </div>
          {a.ranks.overall && (
            <p className="ar-note">{rankText(a.ranks.overall, a.cityLabel)}</p>
          )}
        </div>

        <div className="ar-box">
          <p className="ar-label">Score for each factor (out of 100)</p>
          <div className="ar-factors">
            {FACTORS.map((f) => {
              const v = a.scores[f];
              const r = a.ranks[f];
              return (
                <div key={f}>
                  <div className="ar-f-top"><span>{FACTOR_NAMES[f]}</span><b>{v ?? '–'}</b></div>
                  <div className="ar-bar"><div style={{ width: `${v ?? 0}%`, background: barColor(v) }} /></div>
                  {r && <div className="ar-f-rank">{rankText(r, a.cityLabel)}</div>}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {lines.length > 0 && (
        <>
          <h2>{a.name} in short</h2>
          {lines.map((l, i) => <p key={i} className="ar-summary">{l}</p>)}
        </>
      )}

      <div className="ar-cta">
        <Link href={a.reportHref} className="ar-btn ar-btn-main">See the full {a.name} area report</Link>
        <Link href="/#find" className="ar-btn ar-btn-alt">Check a specific flat here</Link>
      </div>
      <p className="ar-note">
        The full area report shows where each number comes from and when it was recorded. The flat check adds
        sunlight, heat, view, privacy, ventilation, dampness and noise for the exact floor and facing you pick.
      </p>

      {near.length > 0 && (
        <>
          <h2>Areas near {a.name}</h2>
          <ul className="ar-list">
            {near.map((n) => (
              <li key={n.href}>
                <Link href={n.href}>{n.name}</Link>
                <span>{n.overall}/100 · {n.km.toFixed(1)} km</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="ar-src">
        Scores come from government and public records such as police crime records, CPCB air readings,
        electricity and water board reports and the CBSE school list. Much of it is estimated at pincode or zone
        level, so a single street can differ. {updated ? `Scores last updated ${updated}. ` : ''}
        See something wrong? Use the report button next to any figure in the full area report.
      </p>
    </article>
  );
}
