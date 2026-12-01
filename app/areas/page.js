// app/areas/page.js -- list of cities with neighbourhood scores.

import Link from 'next/link';
import { CITIES, loadAreas } from '@/lib/areas/data';

export const metadata = {
  title: 'Neighbourhood scores by city',
  description:
    'Water supply, power, safety, air quality, schools, roads and drainage scores for areas in Bangalore, Hyderabad, Mumbai, Delhi NCR, Chennai, Kolkata, Ahmedabad and Chandigarh.',
  alternates: { canonical: '/areas' },
};

export default function AreasIndex() {
  const { byCity } = loadAreas();
  const cities = Object.values(CITIES)
    .map((c) => ({ ...c, count: new Set((byCity[c.slug] || []).map((a) => a.pin)).size }))
    .filter((c) => c.count > 0);

  return (
    <article>
      <p className="ar-eyebrow">Neighbourhood scores</p>
      <h1>Check an area before you buy or rent</h1>
      <p className="ar-lead">
        Pick a city to see every area we cover, scored out of 100 on water supply, power, safety, air quality,
        schools, roads, drainage and infrastructure.
      </p>
      <div className="ar-cities" style={{ marginTop: 28 }}>
        {cities.map((c) => (
          <Link key={c.slug} href={`/areas/${c.slug}`}>
            <div className="ar-box">
              <strong>{c.label}</strong>
              <span>{c.count} areas</span>
            </div>
          </Link>
        ))}
      </div>
    </article>
  );
}
