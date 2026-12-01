// app/areas/layout.js -- shared shell for the /areas pages (site header +
// this section's stylesheet).

import SiteHeader from '@/components/SiteHeader';
import './areas.css';

export default function AreasLayout({ children }) {
  return (
    <>
      <SiteHeader />
      <main className="ar">{children}</main>
    </>
  );
}
