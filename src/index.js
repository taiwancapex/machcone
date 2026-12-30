// The addresses of Machcone. Pages are static assets; only the front page, /u/ and /r/ pass through this file.
import { pathFrom, validLogin, validRepo } from "./core.js";
import { LEFT, apart, opened } from "./count.js";
import { ORDER } from "./desk.js";
import { feedback } from "./feedback.js";
import { cardReply, pageReply, pictureReply, reply } from "./pages.js";
import { says } from "./rules.js";
import { visitor } from "./visitor.js";

export { Desk } from "./desk.js";

export default {
  async fetch(req, env, ctx) {
    try {
      const url = new URL(req.url),
        ip = visitor(req.headers.get("cf-connecting-ip") || "none"),
        desk = env.DESK.getByName("desk");
      const seen = page => {
        const what = opened(req, page);
        if (what) ctx.waitUntil(desk.count(...apart(what, req, env.HOME_COUNTRY)).catch(() => {}));
      };
      if (url.pathname === "/") {
        seen("front");
        return await env.ASSETS.fetch(req);
      }
      const [, kind, name] = url.pathname.match(/^\/(u|card)\/([^/]+?)\/?$/) || [];
      if (kind && ["GET", "HEAD"].includes(req.method)) {
        const u = kind === "card" ? name.replace(/\.(svg|png)$/, "") : name;
        if (!validLogin(u)) return Response.redirect(url.origin + "/", 302);
        if (kind === "u") seen("map");
        else if (/\.png$/.test(name)) return await pictureReply(url, u, ip, env, ctx);
        return kind === "card" ? await cardReply(url, u, ip, env, ctx) : await pageReply(url, u, ip, env);
      }
      const [, look, carded] = url.pathname.match(/^\/(card|badge)\/([^/]+\/[^/]+)\.svg$/) || [];
      if (carded && ["GET", "HEAD"].includes(req.method))
        return validRepo(carded)
          ? await cardReply(url, carded, ip, env, ctx, look === "badge")
          : Response.redirect(url.origin + "/", 302);
      const [, repo] = url.pathname.match(/^\/r\/([^/]+\/[^/]+?)\/?$/) || [];
      if (repo && ["GET", "HEAD"].includes(req.method)) {
        if (!validRepo(repo)) return Response.redirect(url.origin + "/", 302);
        seen("project");
        return await pageReply(url, repo, ip, env);
      }
      // An address on GitHub with this site's name in place of github.com, or in front of it.
      const to = ["GET", "HEAD"].includes(req.method) && pathFrom(url.pathname);
      if (to) {
        if (opened(req, "")) ctx.waitUntil(desk.count("address").catch(() => {}));
        return Response.redirect(url.origin + to, 302);
      }
      if (!(await env.API_LIMITER.limit({ key: ip })).success)
        return reply(says(429, "Too many requests. Wait a minute."));
      if (url.pathname === "/api/days" && req.method === "GET")
        return reply({ code: 200, body: JSON.stringify(await desk.days()) });
      if (url.pathname === "/api/history" && req.method === "GET") {
        const r = url.searchParams.get("r") || "",
          table = url.searchParams.get("format") === "csv";
        if (!validRepo(r)) return reply(says(400, "That is not a GitHub project."));
        const is = await desk.history(r, table),
          a = reply(is);
        if (table && is.code === 200) {
          a.headers.set("content-type", "text/csv; charset=utf-8");
          a.headers.set(
            "content-disposition",
            `attachment; filename="machcone-${r.toLowerCase().replace("/", "-")}.csv"`,
          );
        }
        return a;
      }
      if (url.pathname === "/api/map" && req.method === "GET") {
        const r = url.searchParams.get("r"),
          u = r ?? url.searchParams.get("u") ?? "",
          after = +url.searchParams.get("after") || 0;
        if (r !== null && !validRepo(r)) return reply(says(400, "That is not a GitHub project."));
        return reply(
          r !== null || validLogin(u) ? await desk.look(u, after) : says(400, "That is not a GitHub username."),
        );
      }
      if (
        req.method === "POST" &&
        ["/api/map", "/api/renew", "/api/opt-out", "/api/left", "/api/feedback"].includes(url.pathname)
      ) {
        // Another site must not spend a visitor's requests.
        if (
          req.headers.get("origin") !== url.origin ||
          !(req.headers.get("content-type") || "").startsWith("application/json")
        )
          return reply(says(403, "Use the page to send this."));
        if (+(req.headers.get("content-length") || 1e9) > (url.pathname === "/api/feedback" ? 6000 : 500))
          return reply(says(413, "Too large."));
        const b = await req.json().catch(() => null);
        if (url.pathname === "/api/feedback") return reply(await feedback(b, ip, env));
        if (url.pathname === "/api/left") {
          if (!LEFT.includes(b?.to)) return reply(says(400, "Unknown site."));
          await desk.count(...apart(["to-" + b.to], req, env.HOME_COUNTRY));
          return new Response(null, { status: 204 });
        }
        if (url.pathname === "/api/map" && typeof b?.r === "string")
          return reply(validRepo(b.r) ? await desk.ask(b.r, ip) : says(400, "That is not a GitHub project."));
        if (typeof b?.u !== "string" || !validLogin(b.u)) return reply(says(400, "That is not a GitHub username."));
        if (url.pathname === "/api/map") return reply(await desk.ask(b.u, ip));
        if (url.pathname === "/api/renew") return reply(await desk.renew(b.u, ip));
        if (!Object.hasOwn(ORDER, b.action)) return reply(says(400, "Unknown action."));
        return reply(await desk.optOut(b.u, b.action, ip));
      }
      if (
        ["GET", "HEAD"].includes(req.method) &&
        !url.pathname.startsWith("/api/") &&
        (req.headers.get("accept") || "").includes("text/html")
      ) {
        const page = await env.ASSETS.fetch(new URL("/404", url));
        return new Response(page.body, { status: 404, headers: page.headers });
      }
      return reply(says(404, "Not found."));
    } catch (e) {
      console.error("request failed", e.message);
      return reply(says(500, "Something went wrong here. Try again in a minute."));
    }
  },
};
