/**
 * What a search engine may list: the product's own front page, and nothing
 * else.
 *
 * Every school's sign-in page used to turn up under a search for the product.
 * A school's address is for the people of that school, who are given it by the
 * school; a list of them in a search result only tells a stranger where the
 * doors are.
 */
const ROOT_DOMAIN = process.env.NEXT_PUBLIC_APP_ROOT_DOMAIN ?? "ekulmis.local";

/** The one address the front page is listed under. */
export const SITE_URL = `https://www.${ROOT_DOMAIN}`;

export const HIDE_FROM_SEARCH = "noindex, nofollow, noarchive";

/** The front page, and the few files a search engine needs to show it. */
const LISTED = /^\/(?:$|robots\.txt$|sitemap\.xml$|icons\/|ekulmis-mark\.png$)/;

export function isProductHost(host: string): boolean {
  const bare = host.split(":")[0].toLowerCase();
  return bare === ROOT_DOMAIN || bare === `www.${ROOT_DOMAIN}`;
}

export function maySearchEnginesList(host: string, pathname: string): boolean {
  return isProductHost(host) && LISTED.test(pathname);
}
