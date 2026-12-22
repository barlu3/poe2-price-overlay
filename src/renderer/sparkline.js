// The little price line.

import { HISTORY_STEPS } from '../shared/pricing.js';
import { hideTip, showTip, svg } from './dom.js';

const WIDTH = 112;
const HEIGHT = 30;
const PADDING = 4;

// The line normally fills the full height between its lowest and highest point. Without a minimum
// range, a price that wobbles by 0.5% would look as dramatic as one that doubled.
const MIN_RANGE = 0.1;

/**
 * @param points from historyIn(): oldest first, steps without trades left out
 * @param {(point) => string} describe tooltip text for one point
 */
export function sparkline(points, describe) {
  const root = svg('svg', { class: 'spark', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, 'aria-hidden': 'true' });
  if (!points.length) return root;

  const prices = points.map((point) => point.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const middle = (low + high) / 2;
  const range = Math.max(high - low, middle * MIN_RANGE);
  // Points keep their true time on the x axis, so a gap in trading stays visible as a long
  // straight stretch instead of being squeezed out.
  const placed = points.map((point) => ({
    point,
    x: WIDTH - PADDING - (point.stepsAgo / (HISTORY_STEPS - 1)) * (WIDTH - 2 * PADDING),
    y: HEIGHT / 2 - ((point.price - middle) / range) * (HEIGHT - 2 * PADDING),
  }));

  const latest = placed.at(-1);
  const dot = svg('circle', { r: 2.5 });
  const moveDot = ({ x, y }) => {
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
  };
  moveDot(latest);
  root.append(svg('polyline', { points: placed.map(({ x, y }) => `${x},${y}`).join(' ') }), dot);

  root.addEventListener('pointermove', (event) => {
    const box = root.getBoundingClientRect();
    const x = ((event.clientX - box.x) / box.width) * WIDTH;
    const nearest = placed.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    moveDot(nearest);
    showTip(describe(nearest.point), box.x + (nearest.x / WIDTH) * box.width, box.y);
  });
  root.addEventListener('pointerleave', () => {
    moveDot(latest);
    hideTip();
  });
  return root;
}
