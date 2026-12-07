// lib/floorplan/layouts.js
// Typical Indian flat layouts, for people who don't have their floor plan
// handy: pick 1, 2 or 3 BHK and see roughly how sun moves through a flat
// like that at this address, floor and facing. Drawn in metres with the
// balcony on the bottom side, then turned into the same shape
// /api/floor-plan/geometry returns, so the rest of the page treats them
// exactly like a read plan. Always labelled as a typical layout, never as
// the person's own flat.

const R = (name, x0, y0, x1, y1, openings = [], outdoor = false) => ({ name, x0, y0, x1, y1, openings, outdoor });
const O = (side, from, to, kind = 'window') => ({ side, from, to, kind });

const LAYOUTS = {
  '1bhk': {
    label: '1 BHK', w: 8, d: 8.4,
    rooms: [
      R('Bedroom', 0, 0, 3.6, 3.6, [O('top', 1.0, 2.6), O('left', 1.0, 2.6)]),
      R('Bath', 3.6, 0, 5.6, 2.2, [O('top', 4.2, 5.0)]),
      R('Kitchen', 5.6, 0, 8, 3.0, [O('top', 6.2, 7.4), O('right', 0.8, 2.2)]),
      R('Passage', 3.6, 2.2, 5.6, 3.6),
      R('Living Room', 0, 3.6, 8, 7.0, [O('left', 4.4, 6.2), O('bottom', 4.6, 6.6, 'balcony_door')]),
      R('Balcony', 3.6, 7.0, 8, 8.4, [O('bottom', 3.6, 8, 'opening'), O('right', 7.0, 8.4, 'opening'), O('top', 4.6, 6.6, 'balcony_door')], true),
    ],
  },
  '2bhk': {
    label: '2 BHK', w: 11, d: 10,
    rooms: [
      R('Bedroom 1', 0, 0, 3.6, 3.6, [O('top', 0.8, 2.6), O('left', 1.0, 2.6)]),
      R('Bath 1', 3.6, 0, 5.4, 2.2, [O('top', 4.0, 4.8)]),
      R('Kitchen', 5.4, 0, 8, 3.2, [O('top', 6.0, 7.4)]),
      R('Bath 2', 8, 0, 11, 3.2, [O('top', 9.0, 9.8), O('right', 0.6, 1.4)]),
      R('Passage', 3.6, 2.2, 5.4, 3.6),
      R('Bedroom 2', 7, 3.2, 11, 7.4, [O('right', 4.2, 6.2), O('bottom', 8.0, 10.0)]),
      R('Living Room', 0, 3.6, 7, 8.6, [O('left', 4.8, 7.0), O('bottom', 1.5, 4.5, 'balcony_door')]),
      R('Balcony', 0, 8.6, 7, 10, [O('bottom', 0, 7, 'opening'), O('left', 8.6, 10, 'opening'), O('top', 1.5, 4.5, 'balcony_door')], true),
    ],
  },
  '3bhk': {
    label: '3 BHK', w: 14, d: 11,
    rooms: [
      R('Bedroom 1', 0, 0, 4, 3.8, [O('top', 1.0, 3.0), O('left', 1.0, 2.8)]),
      R('Bath 1', 4, 0, 5.8, 2.2, [O('top', 4.4, 5.2)]),
      R('Kitchen', 5.8, 0, 8.6, 3.4, [O('top', 6.4, 8.0)]),
      R('Utility', 8.6, 0, 10, 2.0, [O('top', 8.6, 10, 'opening')], true),
      R('Bedroom 2', 10, 0, 14, 3.8, [O('top', 11.0, 13.0), O('right', 1.0, 2.8)]),
      R('Bath 2', 8.6, 2.0, 10, 3.8),
      R('Passage', 4, 2.2, 8.6, 3.8),
      R('Living / Dining', 0, 3.8, 8.6, 9.4, [O('left', 5.0, 8.0), O('bottom', 1.5, 5.0, 'balcony_door')]),
      R('Bedroom 3', 8.6, 3.8, 14, 8.2, [O('right', 4.6, 6.8), O('bottom', 10.4, 12.6)]),
      R('Bath 3', 8.6, 8.2, 11, 9.4, [O('bottom', 9.4, 10.2)]),
      R('Balcony', 0, 9.4, 8.6, 11, [O('bottom', 0, 8.6, 'opening'), O('left', 9.4, 11, 'opening'), O('top', 1.5, 5.0, 'balcony_door')], true),
    ],
  },
};

export const LAYOUT_CHOICES = Object.entries(LAYOUTS).map(([id, l]) => ({ id, label: l.label }));

// Same shape as /api/floor-plan/geometry: rooms in fractions of the
// drawing, plus the true width and the drawing's aspect (height / width).
export function layoutGeometry(id) {
  const l = LAYOUTS[id];
  if (!l) return null;
  const fx = (v) => v / l.w, fy = (v) => v / l.d;
  return {
    north_deg: null,
    plan_width_m: l.w,
    aspect: l.d / l.w,
    typical: l.label,
    note: `A typical ${l.label} layout, not your actual flat.`,
    imageDataUrl: null,
    rooms: l.rooms.map((r) => ({
      name: r.name, outdoor: r.outdoor,
      x0: fx(r.x0), y0: fy(r.y0), x1: fx(r.x1), y1: fy(r.y1),
      openings: r.openings.map((o) => {
        const horiz = o.side === 'top' || o.side === 'bottom';
        return { side: o.side, kind: o.kind, from: horiz ? fx(o.from) : fy(o.from), to: horiz ? fx(o.to) : fy(o.to) };
      }),
    })),
  };
}
