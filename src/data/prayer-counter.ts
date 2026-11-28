/**
 * Live counter on the About page (Our Mission → Prayer card).
 *
 * The count is stored by the site's Cloudflare Worker (worker/index.js) in a
 * Durable Object, so it never resets. It goes up by one for each "Add My Prayer"
 * click and for each page view anywhere on the site, and the public number
 * starts from this value. The Worker and the About page both read it from here.
 */
export const PRAYER_COUNT_START = 3607;
