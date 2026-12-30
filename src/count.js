// What one page view adds to the daily totals. Only a fixed list of sites is told apart, so no address of a visitor's page is kept.
const SITES = [
  ["github", /(^|\.)github\.com$/],
  ["google", /(^|\.)google\.[a-z.]+$/],
  ["bing", /(^|\.)bing\.com$/],
  ["duckduckgo", /(^|\.)duckduckgo\.com$/],
  ["hackernews", /^news\.ycombinator\.com$/],
  ["reddit", /(^|\.)reddit\.com$/],
  ["x", /^(t\.co|(.+\.)?(x|twitter)\.com)$/],
  ["linkedin", /(^|\.)(linkedin\.com|lnkd\.in)$/],
  ["hindcast", /^hindcast\.taiwancapex\.com$/],
  ["nullcline", /^nullcline\.taiwancapex\.com$/],
  ["taiwancapex", /^(www\.|graph\.)?taiwancapex\.com$/],
];
export function opened(req, page) {
  // Browsers say that they open a page; most bots and link previews do not. A page fetched ahead was not seen yet.
  // Browsers that a script drives, our own tests above all, call themselves Headless and are left out too.
  if (
    req.method !== "GET" ||
    /Headless/.test(req.headers.get("user-agent") || "") ||
    req.headers.get("sec-fetch-dest") !== "document" ||
    /prefetch|prerender/.test(req.headers.get("sec-purpose") || "")
  )
    return null;
  let host = "";
  try {
    host = new URL(req.headers.get("referer")).hostname;
  } catch {}
  return [page, "from-" + (host ? SITES.find(([, is]) => is.test(host))?.[0] || "other" : "nowhere")];
}
/** Our other sites, as public/left.js names them. */
export const LEFT = ["taiwancapex", "nullcline", "hindcast"];
/** The same totals once more as `abroad-`, for visits from outside the maintainers' country (the secret HOME_COUNTRY), whose own visits would hide the few others. */
export function apart(what, req, home) {
  const from = req.cf?.country; // T1 is Tor and XX unknown
  return home && from && !["XX", "T1", home].includes(from) && !/Headless/.test(req.headers.get("user-agent") || "")
    ? [...what, ...what.map(w => "abroad-" + w)]
    : what;
}
