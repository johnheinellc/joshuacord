/**
 * Runs on every page (loaded from Layout.astro).
 *
 * - Every page view adds one to the live counter (POST /api/visit).
 * - On pages that show the counter (the About page's Prayer card), it fills in the
 *   live number, counts up to it, refreshes it every 30 seconds while the tab is
 *   visible, and wires up the "Add My Prayer" button.
 *
 * Elements: [data-prayer-count="compact" | "full"] show the number ("3.6K" / "3,607");
 * [data-pray-button] adds a prayer. The backend is worker/index.js.
 */
import { PRAYER_COUNT_START } from '../data/prayer-counter';

const REFRESH_MS = 30_000;
const PRAYED_KEY = 'joshuacord-prayed-at';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en-US');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const outputs = document.querySelectorAll<HTMLElement>('[data-prayer-count]');
let target = PRAYER_COUNT_START;

function paint(value: number) {
  outputs.forEach((el) => {
    el.textContent = el.dataset.prayerCount === 'compact' ? compact.format(value) : full.format(value);
  });
}

/** Shows a new count, counting up to it from the last one. */
function show(count: number) {
  if (!outputs.length || count === target) return;
  const from = target;
  target = count;
  if (reduceMotion || count < from) return paint(count);

  const start = performance.now();
  const duration = Math.min(1500, 400 + (count - from) * 2);
  const step = (now: number) => {
    if (target !== count) return; // a newer count took over
    const progress = Math.min(1, (now - start) / duration);
    paint(Math.round(from + (count - from) * (1 - (1 - progress) ** 3)));
    if (progress < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Calls the counter API; resolves to the count, or null if it's unavailable. */
async function request(method: 'GET' | 'POST', path: string): Promise<number | null> {
  try {
    const response = await fetch(path, { method, keepalive: method === 'POST' });
    if (!response.ok) return null;
    const { count } = await response.json();
    return typeof count === 'number' ? count : null;
  } catch {
    return null;
  }
}

function prayedToday() {
  try {
    return Date.now() - Number(localStorage.getItem(PRAYED_KEY) ?? 0) < ONE_DAY_MS;
  } catch {
    return false;
  }
}

function rememberPrayer() {
  try {
    localStorage.setItem(PRAYED_KEY, String(Date.now()));
  } catch {
    // Private browsing etc.: the button just won't remember across visits.
  }
}

// Count this page view.
request('POST', '/api/visit').then((count) => count !== null && show(count));

if (outputs.length) {
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      request('GET', '/api/prayers').then((count) => count !== null && show(count));
    }
  }, REFRESH_MS);
}

document.querySelectorAll<HTMLButtonElement>('[data-pray-button]').forEach((button) => {
  const thank = () => {
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Thank You for Praying';
  };
  if (prayedToday()) thank();

  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    const count = await request('POST', '/api/prayers');
    if (count === null) {
      button.removeAttribute('aria-disabled');
      button.textContent = 'Please Try Again';
      return;
    }
    show(count);
    rememberPrayer();
    thank();
  });
});
