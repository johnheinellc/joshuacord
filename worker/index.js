/**
 * Cloudflare Worker for joshuacord.org.
 *
 * Pages, images and old-URL redirects are static files in dist/, and Cloudflare
 * serves them before this script runs. This script only answers /api/*, which
 * backs the live counter on the About page (Our Mission → Prayer card):
 *
 *   GET  /api/prayers   current count
 *   POST /api/prayers   "Add My Prayer" button, adds one
 *   POST /api/visit     sent by every page view, adds one
 */
import { DurableObject } from "cloudflare:workers";
import { PRAYER_COUNT_START } from "../src/data/prayer-counter";

/** Per-visitor (IP) caps per 10-minute window, so a script can't run the number up. */
const WINDOW_MS = 10 * 60 * 1000;
const LIMITS = { visits: 100, prayers: 20 };

/** Search crawlers and link previews don't count as visits. */
const BOT_USER_AGENT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

/**
 * Holds the site's one counter. Every update goes through this single object, so
 * increments are applied in order and none are lost; a site this size is far below
 * what one object can handle. Prayers and visits are tallied separately in storage
 * and added together (plus PRAYER_COUNT_START) for the public number.
 */
export class PrayerCounter extends DurableObject {
  /**
   * Recent activity per IP, for the caps above. Kept in memory only: it is never
   * written to storage and is dropped whenever the object goes idle.
   * @type {Map<string, { since: number, visits: number, prayers: number }>}
   */
  recent = new Map();

  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS tallies (name TEXT PRIMARY KEY, value INTEGER NOT NULL)",
      );
      ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO tallies (name, value) VALUES ('prayers', 0), ('visits', 0)",
      );
    });
  }

  /** @returns {number} the public count */
  count() {
    const { total } = this.ctx.storage.sql.exec("SELECT SUM(value) AS total FROM tallies").one();
    return PRAYER_COUNT_START + Number(total);
  }

  /**
   * Adds one prayer or visit, unless this IP is over its cap, and returns the new count.
   * @param {"prayers" | "visits"} kind
   * @param {string} ip
   * @returns {number}
   */
  add(kind, ip) {
    if (this.#withinLimit(kind, ip)) {
      this.ctx.storage.sql.exec("UPDATE tallies SET value = value + 1 WHERE name = ?", kind);
    }
    return this.count();
  }

  #withinLimit(kind, ip) {
    const now = Date.now();
    if (this.recent.size > 5000) {
      for (const [key, entry] of this.recent) {
        if (now - entry.since > WINDOW_MS) this.recent.delete(key);
      }
    }
    let entry = this.recent.get(ip);
    if (!entry || now - entry.since > WINDOW_MS) {
      entry = { since: now, visits: 0, prayers: 0 };
      this.recent.set(ip, entry);
    }
    entry[kind] += 1;
    return entry[kind] <= LIMITS[kind];
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Anything else that reaches the script (e.g. a mistyped URL) gets the site's usual response.
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      return await handleApi(request, env, url);
    } catch (error) {
      console.error(JSON.stringify({ message: "Counter request failed", path: url.pathname, error: String(error) }));
      return json({ error: "Counter unavailable" }, 503);
    }
  },
};

async function handleApi(request, env, url) {
  const counter = env.PRAYER_COUNTER.get(env.PRAYER_COUNTER.idFromName("site"));
  const isPrayer = url.pathname === "/api/prayers";
  const isVisit = url.pathname === "/api/visit";

  if (isPrayer && request.method === "GET") {
    return json({ count: await counter.count() });
  }

  if ((isPrayer || isVisit) && request.method === "POST") {
    // Only the site's own pages may add to the count.
    if (request.headers.get("Origin") !== url.origin) return json({ error: "Forbidden" }, 403);

    if (isVisit && BOT_USER_AGENT.test(request.headers.get("User-Agent") ?? "")) {
      return json({ count: await counter.count() });
    }
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    return json({ count: await counter.add(isPrayer ? "prayers" : "visits", ip) });
  }

  return json({ error: "Not found" }, 404);
}

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
