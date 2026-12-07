import { Suspense } from 'react';
import SiteHeader from '@/components/SiteHeader';
import FlatSun from '@/components/flat-sun/FlatSun';

export const metadata = {
  title: 'Your flat in 3D',
  description: 'Upload your floor plan and see where direct sun falls in every room, through the year, with the buildings around you.',
  alternates: { canonical: '/flat-sun' },
  robots: { index: false },
};

// Opened in a new tab from the flat section of the report (it carries the
// address, floor, facing and picked building in the URL). useSearchParams
// needs the Suspense boundary for the static build.
export default function FlatSunPage() {
  return (
    <div style={{ minHeight: '100vh' }}>
      <SiteHeader />
      <Suspense fallback={null}>
        <FlatSun />
      </Suspense>
    </div>
  );
}
