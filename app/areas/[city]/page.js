// app/areas/[city]/page.js -- every area we cover in one city, with plain
// links to each area page (so Google can find them all), plus the top 5
// areas per factor (answers searches like "areas in Hyderabad with good water").

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CITIES, getCity, FACTOR_NAMES } from '@/lib/areas/data';

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.values(CITIES).map((c) => ({ city: c.slug }));
}

const TOP_FACTORS = ['water', 'power', 'crime', 'air', 'schools', 'sewerage'];

function uniqByPin(list) {
  return [...new Map(list.map((a) => [a.pin, a])).values()];
}

export async function generateMetadata({ params }) {
  const { city } = await params;
  const c = getCity(city);
  if (!c) return {};
  const n = uniqByPin(c.areas).length;
  const title = `Neighbourhood scores for ${n} areas in ${c.label}`;
  const description =
    `Water supply, power, safety, air quality, schools, roads and drainage scores for ${n} areas in ${c.label}` +
    `${c.also ? ` (${c.also})` : ''}, from government and public records. Compare areas before you buy or rent.`;
  return {
    title,
    description,
    alternates: { canonical: `/areas/${c.slug}` },
    openGraph: { title: `${title} | BlindSpot`, description, url: `/areas/${c.slug}` },
  };
}

export default async function CityPage({ params }) {
  const { city } = await params;
  const c = getCity(city);
  if (!c || !c.areas.length) notFound();

  const unique = uniqByPin(c.areas);

  // Group by district (PIN_META `area`), A-Z inside each group.
  const groups = {};
  for (const a of c.areas) (groups[a.district || 'Other'] ||= []).push(a);
  const groupNames = Object.keys(groups).sort();
  for (const g of groupNames) groups[g].sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }));

  return (
    <article>
      <nav className="ar-crumbs" aria-label="Breadcrumb">
        <Link href="/areas">Areas</Link><span>/</span>{c.label}
      </nav>

      <p className="ar-eyebrow">Neighbourhood scores · {c.label}</p>
      <h1>Every {c.label} area we cover</h1>
      <p className="ar-lead">
        {unique.length} areas in {c.label}{c.also ? ` (${c.also})` : ''}, each scored out of 100 on water supply,
        power, safety, air quality, schools, roads, drainage and infrastructure, from government and public records.
        Pick an area to see its scores.
      </p>

      <h2>Top 5 areas for each factor</h2>
      <div className="ar-tops">
        {TOP_FACTORS.map((f) => {
          const withScore = unique.filter((a) => a.scores[f] != null);
          if (new Set(withScore.map((a) => a.scores[f])).size < 2) return null; // city-level data, nothing to rank
          const best = Math.max(...withScore.map((a) => a.scores[f]));
          const atBest = withScore.filter((a) => a.scores[f] === best).length;
          if (atBest > 5) {
            // A top-5 list would just be 5 random picks out of a big tie.
            return (
              <div key={f} className="ar-box">
                <p className="ar-label">{FACTOR_NAMES[f]}</p>
                <p className="ar-note" style={{ marginTop: 0 }}>{atBest} areas share the top score of {best}. This factor comes from zone-level records, so many areas get the same number.</p>
              </div>
            );
          }
          const top = withScore.sort((x, y) => y.scores[f] - x.scores[f]).slice(0, 5);
          return (
            <div key={f} className="ar-box">
              <p className="ar-label">{FACTOR_NAMES[f]}</p>
              <ol>
                {top.map((a) => (
                  <li key={a.pin}><Link href={a.href}>{a.name}</Link><span>{a.scores[f]}</span></li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>

      <h2>All areas</h2>
      {groupNames.map((g) => (
        <section key={g} className="ar-group">
          <h3>{g}</h3>
          <ul className="ar-list">
            {groups[g].map((a) => (
              <li key={a.href}>
                <Link href={a.href}>{a.name}</Link>
                <span>{a.overall}/100</span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <p className="ar-src">
        Scores come from government and public records. Much of it is estimated at pincode or zone level, so a
        single street can differ. Open an area for its full report and sources.
      </p>
    </article>
  );
}
