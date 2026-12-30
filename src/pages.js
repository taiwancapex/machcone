// Answers for the pages, cards and badges. The JSON of the API uses reply().
import { badge, card, projectCard } from "./card.js";
import { HEIGHT, WIDTH, picture } from "./png.js";

const parse = t => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

/** /card/<login>.svg, /card/<owner>/<project>.svg and, as one line, /badge/<owner>/<project>.svg. GitHub fetches these for everybody from a few addresses, so they are kept at the edge for an hour. */
export async function cardReply(url, login, ip, env, ctx, line = false) {
  const theme = ["dark", "light"].includes(url.searchParams.get("theme")) ? url.searchParams.get("theme") : "auto",
    key = `${url.origin}/${line ? "badge" : "card"}/${login.toLowerCase()}.svg?theme=${line ? "" : theme}`;
  const kept = await caches.default.match(key);
  if (kept) return kept;
  if (!(await env.CARD_LIMITER.limit({ key: ip })).success) return new Response("Too many requests", { status: 429 });
  const desk = env.DESK.getByName("desk"),
    drawn = line
      ? badge(await desk.projectBrief(login))
      : login.includes("/")
        ? projectCard(await desk.projectBrief(login), theme)
        : card(parse(await desk.brief(login, true)), theme);
  const r = new Response(drawn, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
  ctx.waitUntil(caches.default.put(key, r.clone()));
  return r;
}
/** /card/<login>.png, for link previews. Without a finished map it is the picture of the site. */
export async function pictureReply(url, login, ip, env, ctx) {
  const key = `${url.origin}/card/${login.toLowerCase()}.png`,
    kept = await caches.default.match(key);
  if (kept) return kept;
  if (!(await env.CARD_LIMITER.limit({ key: ip })).success) return new Response("Too many requests", { status: 429 });
  const b = parse(await env.DESK.getByName("desk").brief(login, false));
  if (!b)
    return new Response(null, {
      status: 302,
      headers: { location: `${url.origin}/brand/preview.png`, "cache-control": "no-store" },
    });
  const r = new Response(await picture(b), {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
  ctx.waitUntil(Promise.all([caches.default.put(key, r.clone()), env.DESK.getByName("desk").count("picture")]));
  return r;
}
/** /u/<login> and /r/<owner>/<project>: the page itself, with the map's own words for whoever previews the link. */
export async function pageReply(url, login, ip, env) {
  const project = login.includes("/");
  const page = await env.ASSETS.fetch(new URL("/", url)),
    b = (await env.CARD_LIMITER.limit({ key: ip })).success
      ? project
        ? await env.DESK.getByName("desk").words(login)
        : parse(await env.DESK.getByName("desk").brief(login, false))
      : null;
  const put = (name, value) => ({
      element(e) {
        e.setAttribute(name, value);
      },
    }),
    w = new HTMLRewriter()
      .on("head", {
        element(e) {
          e.append('<meta name="robots" content="noindex">', { html: true });
        },
      })
      .on('link[rel="canonical"],meta[property="og:url"],script[type="application/ld+json"]', {
        element(e) {
          e.remove();
        },
      }) // those describe the front page
      // The page says at once what it is reading, so that the front page does not flash up first.
      .on("#intro", put("hidden", ""))
      .on("#status", {
        element(e) {
          e.removeAttribute("hidden");
          e.setInnerContent(`Reading ${login}`);
        },
      })
      .on("#u", put("value", login));
  if (b)
    w.on("title", {
      element(e) {
        e.setInnerContent(`${b.title} | Machcone`);
      },
    })
      .on('meta[property="og:title"]', put("content", b.title))
      .on('meta[property="og:description"],meta[name="description"]', put("content", b.facts));
  if (b && !project)
    w.on('meta[property="og:image"]', {
      element(e) {
        e.setAttribute("content", `${url.origin}/card/${b.login}.png`);
        e.after(
          `<meta property="og:image:width" content="${WIDTH}"><meta property="og:image:height" content="${HEIGHT}">`,
          { html: true },
        );
      },
    });
  const r = w.transform(page),
    h = new Headers(r.headers);
  h.set("cache-control", "no-cache");
  h.delete("etag");
  return new Response(r.body, { status: 200, headers: h });
}
/** An answer of the API. */
export const reply = ({ code, body }) =>
  new Response(body, {
    status: code,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
