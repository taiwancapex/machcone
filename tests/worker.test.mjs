// The whole Worker under `wrangler dev`, with a fake GitHub, a fake deps.dev and a fake ecosyste.ms.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, execSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { visitor } from "../src/visitor.js";
import { apart } from "../src/count.js";
const free = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
const wait = ms => new Promise(r => setTimeout(r, ms));
let base,
  start,
  child,
  fake,
  dir,
  log = "";
const seen = { gql: 0, deps: 0, counts: 0, atOnce: 0, side: 0, agents: new Set(), most: 0, now: 0, auth: new Set() },
  gists = {},
  merged = {},
  broken = new Set();
let nowBroken = false,
  limited = 0,
  slow = 0,
  hold = null,
  pace = 0;
const came = {};
const id = l => [...l].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

function gql(q, v) {
  if (/mine:search/.test(q))
    return {
      user: { websiteUrl: "https://huggingface.co/" + v.l, socialAccounts: { nodes: [] } },
      asked: { nodes: [] },
      others: { nodes: [] },
      mine: {
        nodes: [
          {
            title: "stuck",
            url: "https://github.com/org/x/pull/1",
            updatedAt: new Date().toISOString(),
            createdAt: "2026-01-01T00:00:00Z",
            isDraft: false,
            reviewDecision: null,
            mergeable: "CONFLICTING",
            repository: { nameWithOwner: "org/x" },
            author: { __typename: "User", login: v.l },
          },
        ],
      },
    };
  if (/pullRequests\(states:MERGED/.test(q)) {
    if (v.n === "none") return { repository: null };
    const pr = (l, at) => ({
      title: "by " + l,
      url: "https://github.com/x",
      mergedAt: `2026-01-0${at}T00:00:00Z`,
      author: l && {
        __typename: l === "robot" ? "Bot" : "User",
        login: l,
        avatarUrl: "https://avatars.githubusercontent.com/u/1",
        ...(l === "robot" ? {} : { databaseId: id(l) }),
      },
    });
    if (/pageInfo/.test(q))
      return {
        repository: {
          pullRequests: v.a
            ? { pageInfo: { hasNextPage: false }, nodes: [pr("member", 1), pr(null, 1)] }
            : {
                pageInfo: { hasNextPage: true, endCursor: "2" },
                nodes: [pr("robot", 5), pr("leaver", 4), pr("member", 3)],
              },
        },
      };
    const user = v.o === "leaver";
    return {
      repository: {
        nameWithOwner: `${v.o}/${v.n}`,
        description: "A thing",
        isPrivate: v.n === "secret",
        isArchived: false,
        stargazerCount: 3,
        createdAt: "2020",
        owner: {
          __typename: user ? "User" : "Organization",
          login: v.o,
          avatarUrl: "https://avatars.githubusercontent.com/u/2",
          ...(user ? { databaseId: id(v.o) } : {}),
        },
        pullRequests: { totalCount: 5 },
      },
    };
  }
  const l = v.l;
  if (/gists\(/.test(q))
    return ["ghost", "keeper"].includes(l)
      ? { user: null }
      : {
          user: {
            databaseId: id(l),
            login: l,
            gists: {
              nodes: (gists[l] || []).map(([at, ...n]) => ({
                createdAt: `2026-01-0${at}T00:00:00Z`,
                files: n.map(name => ({ name })),
              })),
            },
          },
        };
  if (l)
    return l === "ghost"
      ? { user: null }
      : {
          user: {
            databaseId: id(l),
            login: l,
            name: null,
            avatarUrl: "https://avatars.githubusercontent.com/u/1",
            repositories: { nodes: [] },
          },
          reviewed: { issueCount: 2 },
        };
  if (/first:1,query:\$q/.test(q)) {
    seen.renew = (seen.renew || 0) + 1;
    return { search: { issueCount: merged[v.q.match(/author:(\S+)/)[1]] || 1 } };
  }
  if (/pageInfo/.test(q)) {
    const who = v.q.match(/author:(\S+)/)[1],
      many = who === "busy" ? 60 : merged[who] || 1;
    return {
      search: {
        issueCount: many,
        pageInfo: { hasNextPage: false },
        nodes: Array.from({ length: many }, (_, i) => ({
          title: `fix ${i}`,
          url: "https://github.com/x",
          mergedAt: "2026-01-02T00:00:00Z",
          additions: 1,
          deletions: 1,
          repository: { nameWithOwner: `org/${who}${i}`, stargazerCount: i, isPrivate: false, isArchived: false },
        })),
      },
    };
  }
  const out = {};
  for (const m of q.matchAll(/(r\d+):repository\(owner:"[^"]+",name:"([^"]+)"/g))
    out[m[1]] = /isArchived isPrivate}/.test(q)
      ? null
      : { npm: { text: JSON.stringify({ name: m[2] }) }, props: { text: "x=1" } };
  for (const m of q.matchAll(/([hr]\d+):search/g)) out[m[1]] = { nodes: [] };
  return out;
}
// The shell is not the server: on Linux and macOS the whole process group has to end, or the port stays taken.
const stop = () =>
  process.platform === "win32"
    ? execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" })
    : process.kill(-child.pid, "SIGKILL");
before(async () => {
  fake = http.createServer((q, s) => {
    let b = "";
    q.on("data", c => (b += c));
    q.on("end", async () => {
      seen.most = Math.max(seen.most, ++seen.now);
      const end = (c, o, h = {}) => {
        seen.now--;
        s.writeHead(c, { "content-type": "application/json", ...h });
        s.end(JSON.stringify(o));
      };
      if (q.url.startsWith("/users/keeper/gists"))
        return end(
          200,
          (gists.keeper || []).map(([at, ...n]) => ({
            public: true,
            created_at: `2026-01-0${at}T00:00:00Z`,
            files: Object.fromEntries(n.map(x => [x, {}])),
          })),
        );
      if (q.url.startsWith("/crates.io/")) return end(503, {});
      if (q.url.startsWith("/huggingface.co/api/users/")) return end(200, { numModels: 3 });
      if (q.url.startsWith("/huggingface.co/")) return end(200, [{ id: "me/model", downloads: 7 }]);
      if (q.url === "/graphql") {
        seen.gql++;
        seen.auth.add(q.headers.authorization);
        const { query, variables } = JSON.parse(b),
          refused = variables.q?.includes("author:closed ");
        if (variables.l) came[variables.l] ??= Date.now();
        if (pace) await wait(pace);
        if (hold) await hold;
        if (limited-- > 0) return end(403, { message: "API rate limit exceeded" }, { "retry-after": "2" });
        if (nowBroken && query.includes("mine:search")) return end(502, {});
        if (broken.has(variables.l)) return end(502, {});
        if (variables.q?.includes("author:heavy ") && query.includes("additions")) {
          seen.heavy = (seen.heavy || 0) + 1;
          return end(502, {});
        }
        const data = gql(query, variables);
        if (refused) {
          data.search.nodes.push(null);
          return end(200, { data, errors: [{ type: "FORBIDDEN" }] });
        }
        return end(200, data.user === null ? { data, errors: [{ type: "NOT_FOUND" }] } : { data });
      }
      if (q.url === "/api/v1/packages/bulk_lookup") {
        seen.counts++;
        seen.agents.add(q.headers["user-agent"]);
        seen.side = Math.max(seen.side, ++seen.atOnce);
        await wait(300);
        seen.atOnce--;
        if (slow-- > 0) return end(429, {}, { "retry-after": "60" });
        const { purls, compact } = JSON.parse(b);
        if (q.method !== "POST" || !compact || purls.length > 100) return end(400, {});
        return end(
          200,
          purls
            .filter(p => !p.includes("unknown"))
            .flatMap(p => {
              const name = decodeURIComponent(p.slice("pkg:npm/".length));
              return [
                {
                  name,
                  registry: { name: "npmjs.org" },
                  dependent_packages_count: 40,
                  repository_url: `https://github.com/org/${name}`,
                },
                { name, registry: { name: "mirror.example" }, dependent_packages_count: 9 },
              ];
            }),
        );
      }
      seen.deps++;
      if (q.url.includes("weird")) return end(400, {});
      end(200, { versions: [] }); // the Maven packages of a repository
    });
  });
  const fp = await free(),
    wp = await free();
  await new Promise(r => fake.listen(fp, "127.0.0.1", r));
  dir = mkdtempSync(path.join(os.tmpdir(), "machcone-"));
  base = `http://127.0.0.1:${wp}`;
  start = async (...more) => {
    child = spawn(
      "npx wrangler dev",
      [
        "--port",
        wp,
        "--ip",
        "127.0.0.1",
        "--inspector-port",
        await free(),
        "--persist-to",
        `"${dir}"`,
        "--var",
        "EXAMPLES:-",
        "--var",
        `GITHUB_URL:http://127.0.0.1:${fp}/graphql`,
        "--var",
        `DEPS_URL:http://127.0.0.1:${fp}`,
        "--var",
        `COUNTS_URL:http://127.0.0.1:${fp}`,
        "--var",
        `SITES_URL:http://127.0.0.1:${fp}`,
        "--var",
        "GITHUB_TOKEN:test-token",
        ...more,
      ],
      {
        shell: true,
        detached: process.platform !== "win32",
        env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      },
    );
    child.stdout.on("data", c => (log += c));
    child.stderr.on("data", c => (log += c));
    for (let i = 0; i < 360; i++) {
      try {
        if ((await fetch(base + "/robots.txt")).ok) return;
      } catch {}
      await wait(500);
    }
    throw new Error("wrangler did not start\n" + log);
  };
  await start();
});
after(async () => {
  try {
    stop();
  } catch {}
  fake.closeAllConnections();
  fake.close();
  for (let i = 0; i < 20; i++)
    try {
      rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      await wait(300);
    }
});

const call = async (p, body, { ip = "198.51.100.1", headers = {} } = {}) => {
  const r = await fetch(
    base + p,
    body === undefined
      ? { headers: { "cf-connecting-ip": ip } }
      : {
          method: "POST",
          headers: { "cf-connecting-ip": ip, origin: base, "content-type": "application/json", ...headers },
          body: typeof body === "string" ? body : JSON.stringify(body),
        },
  );
  return [r.status, await r.json(), r];
};
let turn = 0;
const look = u => call("/api/map?u=" + u, undefined, { ip: `203.0.${(turn >> 8) & 255}.${turn++ & 255}` });
const done = async (u, ms = 30000) => {
  for (const t = Date.now(); Date.now() - t < ms; await wait(150)) {
    const r = await look(u);
    if (r[0] !== 202) return r;
  }
  throw new Error(u + " still waits\n" + log.slice(-1500));
};

test("addresses of one IPv6 customer are one visitor", () => {
  assert.equal(visitor("2001:db8:1:2:aaaa::1"), visitor("2001:0db8:1:2::9"));
  assert.notEqual(visitor("2001:db8:1:2::1"), visitor("2001:db8:1:3::1"));
  assert.equal(visitor("::1"), "0:0:0:0");
  assert.equal(visitor("192.0.2.1"), "192.0.2.1");
});
test("a map is made once, kept, and carries no account number", async () => {
  assert.equal((await look("alice"))[1].missing, true);
  const two = await Promise.all([call("/api/map", { u: "alice" }), call("/api/map", { u: "Alice" })]);
  for (const [c] of two) assert.equal(c, 202);
  const [c, d, r] = await done("ALICE");
  assert.equal(c, 200);
  assert.equal(d.login, "alice");
  assert.equal(d.id, undefined);
  assert.equal(d.projects[0].packages[0].total, 40);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const n = seen.gql;
  assert.equal((await call("/api/map", { u: "alice" }))[0], 200);
  assert.equal(seen.gql, n);
  assert.deepEqual([...seen.auth], ["Bearer test-token"]);
});
test("a map lists what waits and what the account links elsewhere, and does without a site that fails", async () => {
  await call("/api/map", { u: "hub" }, { ip: "198.51.100.60" });
  const [c, d] = await done("hub");
  assert.equal(c, 200);
  assert.deepEqual(
    d.waiting.yours.map(p => [p.title, p.why]),
    [["stuck", ["conflict"]]],
  );
  assert.deepEqual(
    d.places.sites.map(p => [p.site, p.facts, p.items[0].count]),
    [["Hugging Face", [[3, "model"]], 7]],
  );
  nowBroken = true;
  await call("/api/map", { u: "hub2" }, { ip: "198.51.100.60" });
  const [e, f] = await done("hub2");
  nowBroken = false;
  assert.equal(e, 200);
  assert.equal(f.waiting, null);
  assert.equal(f.projects.length, 1);
});
test("work beyond one alarm's calls goes on in the next, without asking twice", async () => {
  const n = seen.deps,
    k = seen.counts;
  await call("/api/map", { u: "busy" }, { ip: "198.51.100.2" });
  const [c, d] = await done("busy");
  assert.equal(c, 200);
  assert.equal(d.projects.length, 40);
  assert.ok(d.projects.every(p => p.packages[0]?.total === 40));
  assert.equal(seen.deps - n, 40);
  assert.equal(seen.counts - k, 1);
});
test("the queue is served in order and tells the place", async () => {
  let go;
  hold = new Promise(r => (go = r));
  const ip = "198.51.100.3";
  await call("/api/map", { u: "q1" }, { ip });
  await call("/api/map", { u: "q2" }, { ip });
  const [c, d] = await call("/api/map", { u: "q3" }, { ip });
  assert.equal(c, 202);
  assert.equal(d.ahead, 2);
  hold = null;
  go();
  assert.equal((await done("q3"))[0], 200);
  assert.equal((await look("q1"))[0], 200);
});
test("three maps are made side by side", async () => {
  const ip = "198.51.100.33";
  pace = 200;
  for (const u of ["s1", "s2", "s3", "s4"]) await call("/api/map", { u }, { ip }); // the first alarm has s1 alone
  for (const u of ["s1", "s2", "s3", "s4"]) assert.equal((await done(u))[0], 200);
  pace = 0;
  const [a, b, c] = ["s2", "s3", "s4"].map(u => came[u]);
  assert.ok(Math.max(a, b, c) - Math.min(a, b, c) < 200, JSON.stringify(came));
  assert.equal(seen.side, 1, "ecosyste.ms is asked one question at a time");
  assert.deepEqual([...seen.agents], ["machcone (https://machcone.taiwancapex.com; mailto:research@taiwancapex.com)"]);
});
test("a young map is made again only when there is new merged work, and one account is checked once in ten minutes", async () => {
  const ip = "198.51.100.40",
    renew = (u, ip2 = ip) => call("/api/renew", { u }, { ip: ip2 });
  for (const u of ["fresh1", "fresh2"]) {
    await call("/api/map", { u }, { ip });
    await done(u);
  }
  const [, was] = await look("fresh1"),
    n = seen.gql;
  assert.equal(was.merged, 1);
  let [c, d] = await renew("fresh1");
  assert.equal(c, 200);
  assert.equal(d.same, true);
  assert.equal(seen.gql, n + 1);
  merged.fresh1 = 2;
  [c, d] = await renew("Fresh1", "198.51.100.41");
  assert.equal(c, 429);
  assert.match(d.error, /few minutes ago/);
  assert.equal(seen.gql, n + 1);
  assert.equal((await look("fresh1"))[1].at, was.at);
  const [, old] = await look("fresh2"),
    after = Date.parse(old.at),
    newer = () => call(`/api/map?u=fresh2&after=${after}`, undefined, { ip: "198.51.100.42" });
  assert.equal((await newer())[0], 404); // the map on the page never counts as a newer one
  merged.fresh2 = 3;
  let go;
  hold = new Promise(r => (go = r));
  const two = renew("fresh2");
  await wait(300);
  hold = null;
  go();
  [c] = await two;
  assert.equal(c, 202);
  for (let i = 0; i < 200 && ([c, d] = await newer())[0] === 202; i++) await wait(150);
  assert.equal(c, 200);
  assert.equal(d.merged, 3);
  assert.ok(Date.parse(d.at) > after);
  assert.equal((await renew("never1"))[0], 202);
  await done("never1"); // without a map it is an ordinary request
  assert.equal((await call("/api/renew", { u: "fresh2" }, { headers: { origin: "https://evil.example" } }))[0], 403);
});
test("one visitor gets ten new maps an hour, and finished ones stay open", async () => {
  const ip = "2001:db8:5:5::1";
  for (let i = 0; i < 10; i++) assert.equal((await call("/api/map", { u: "lim" + i }, { ip }))[0], 202);
  assert.equal((await call("/api/map", { u: "limx" }, { ip: "2001:db8:5:5::2" }))[0], 429);
  assert.equal((await call("/api/map", { u: "alice" }, { ip }))[0], 200);
  await done("lim9");
});
test("an unknown account and wrong input are explained", async () => {
  await call("/api/map", { u: "ghost" }, { ip: "198.51.100.4" });
  const [c, d] = await done("ghost");
  assert.equal(c, 404);
  assert.match(d.error, /no personal account/);
  assert.equal((await look("a%20b"))[0], 400);
  assert.equal((await call("/api/map", { u: "x y" }))[0], 400);
  assert.equal((await call("/api/map", "{"))[0], 400);
  assert.equal((await call("/api/map", { u: "a", pad: "x".repeat(600) }))[0], 413);
  assert.equal((await call("/api/map", { u: "bob" }, { headers: { origin: "https://evil.example" } }))[0], 403);
  assert.equal((await call("/api/map", { u: "bob" }, { headers: { "content-type": "text/plain" } }))[0], 403);
  assert.equal((await call("/api/else"))[0], 404);
});
test("GitHub's limit pauses the queue instead of failing the map", async () => {
  limited = 1;
  await call("/api/map", { u: "slow" }, { ip: "198.51.100.5" });
  await wait(1200);
  assert.equal((await look("slow"))[1].resting, true);
  assert.equal(limited, 0);
  assert.equal((await done("slow", 90000))[0], 200);
});
test("a source that keeps failing ends in an error, and the queue goes on", { timeout: 240000 }, async () => {
  broken.add("bad");
  await call("/api/map", { u: "bad" }, { ip: "198.51.100.6" });
  await call("/api/map", { u: "good" }, { ip: "198.51.100.6" });
  assert.equal((await done("good"))[0], 200);
  for (let i = 0; i < 4; i++) await call("/api/map", { u: "bad" }, { ip: "198.51.100.6" });
  assert.equal((await look("bad"))[0], 202);
  assert.equal((await done("bad", 200000))[0], 502);
});
test("a question that takes GitHub too long is asked again without the line counts", async () => {
  await call("/api/map", { u: "heavy" }, { ip: "198.51.100.44" });
  const [c, d] = await done("heavy");
  assert.equal(c, 200);
  assert.equal(d.merged, 1);
  assert.equal(seen.heavy, 1);
});
test("a card and a link preview come from finished maps only, and never start one", async () => {
  const text = async (p, ip = "192.0.2.10") => {
    const r = await fetch(base + p, { redirect: "manual", headers: { "cf-connecting-ip": ip } });
    return [r.status, await r.text(), r.headers];
  };
  const [c, svg, h] = await text("/card/Alice.svg");
  assert.equal(c, 200);
  assert.match(h.get("content-type"), /svg/);
  assert.match(h.get("content-security-policy"), /sandbox/);
  assert.match(svg, />alice0</);
  assert.match(svg, />40</);
  assert.match((await text("/card/unseen.svg"))[1], /no map right now/);
  assert.match((await text("/u/unseen"))[1], /<title>Machcone: see which packages depend on your GitHub work<\/title>/);
  assert.equal((await look("unseen"))[1].missing, true);
  const [, page, ph] = await text("/u/alice");
  assert.match(page, /<title>alice has 1 pull request in alice0, a dependency of 40 packages \| Machcone<\/title>/);
  assert.match(page, /og:title" content="alice has 1/);
  assert.match(page, /noindex/);
  assert.doesNotMatch(page, /canonical|ld\+json|og:url/);
  assert.match(ph.get("content-security-policy"), /script-src 'self'/);
  for (const [from, to] of [
    ["/Alice", "/u/Alice"],
    ["/@alice", "/u/alice"],
    ["/alice/project", "/r/alice/project"],
    ["/alice/", "/u/alice"],
    ["/alice/a%22b", "/u/alice"],
    ["/alice/project/pull/3/files?w=1", "/r/alice/project"],
    ["/https://github.com/alice/project/issues", "/r/alice/project"],
    ["/https://github.com/", "/"],
  ]) {
    const [c, , h] = await text(from);
    assert.equal(c, 302, from);
    assert.equal(h.get("location"), base + to);
  }
  for (const p of ["/a.php", "/u", "/r", "/r/alice", "/api/none", "/a/b/c"]) assert.equal((await text(p))[0], 404, p);
  assert.equal((await text("/guide"))[0], 200);
  assert.equal((await text("/u/a%22b"))[0], 302);
  assert.equal((await text("/card/%3Csvg%3E.svg"))[0], 302);
});
test("a shared link has a picture of that map, and the site's own picture without one", async () => {
  const get = p => fetch(base + p, { redirect: "manual", headers: { "cf-connecting-ip": "192.0.2.11" } }),
    r = await get("/card/Alice.png"),
    b = new Uint8Array(await r.arrayBuffer());
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.deepEqual([...b.slice(1, 4)], [80, 78, 71]);
  assert.equal(new DataView(b.buffer).getUint32(16), 1200);
  const none = await get("/card/unseen.png");
  assert.equal(none.status, 302);
  assert.match(none.headers.get("location"), /brand\/preview\.png$/);
  assert.equal((await look("unseen"))[1].missing, true);
  assert.match(await (await get("/u/alice")).text(), /og:image" content="[^"]+\/card\/alice\.png"/);
  assert.match(await (await get("/u/unseen")).text(), /og:image" content="[^"]+preview\.png"/);
});
test("daily totals count visits of browsers and carry no names", async () => {
  const get = (p, h) => fetch(base + p, { headers: { "cf-connecting-ip": "192.0.2.12", ...h } }).then(r => r.text()),
    days = async () => Object.values(JSON.parse(await get("/api/days")).days)[0],
    was = await days();
  await get("/", { "sec-fetch-dest": "document", referer: "https://news.ycombinator.com/" });
  await get("/u/alice", { "sec-fetch-dest": "document", referer: "https://secret.example/alice" });
  await get("/u/alice");
  await get("/alice/project/pull/3", { "sec-fetch-dest": "document" });
  await get("/", { "sec-fetch-dest": "document", "user-agent": "Mozilla/5.0 HeadlessChrome/159.0.0.0 Safari/537.36" });
  await wait(500);
  const now = await days(),
    more = k => (now[k] || 0) - (was[k] || 0);
  assert.deepEqual(["front", "map", "from-hackernews", "from-other", "address"].map(more), [1, 1, 1, 1, 1]);
  assert.ok(now.asked > 0 && now.made > 0);
  assert.doesNotMatch(JSON.stringify(now), /alice|secret/);
});
test("a followed link to our other sites is counted, and nothing else is accepted", async () => {
  const days = async () => Object.values((await call("/api/days"))[1].days)[0],
    was = await days(),
    post = (body, h = {}) =>
      fetch(base + "/api/left", {
        method: "POST",
        headers: { origin: base, "content-type": "application/json", ...h },
        body: JSON.stringify(body),
      }).then(r => r.status);
  assert.deepEqual(
    [
      await post({ to: "nullcline" }),
      await post({ to: "alice" }),
      await post(null),
      await post({ to: "nullcline" }, { origin: "https://other.example" }),
    ],
    [204, 400, 400, 403],
  );
  const now = await days();
  assert.equal(now["to-nullcline"], (was["to-nullcline"] || 0) + 1);
  assert.doesNotMatch(JSON.stringify(now), /alice/);
});
test("feedback keeps the text and the kind of page, and nothing else is accepted", async () => {
  const post = (body, h = {}, ip = "198.51.100.90") =>
    fetch(base + "/api/feedback", {
      method: "POST",
      headers: { origin: base, "content-type": "application/json", "cf-connecting-ip": ip, ...h },
      body: JSON.stringify(body),
    }).then(r => r.status);
  assert.deepEqual(
    [
      await post({ page: "/u", message: "Which\u0007 dot is mine?" }),
      await post({ page: "/", message: "Clear" }),
      await post({ page: "/u/alice", message: "x" }),
      await post({ page: "/", message: "  " }),
      await post({ page: "/", message: "x".repeat(1001) }),
      await post(null),
      await post({ page: "/", message: "x" }, { origin: "https://other.example" }),
      await post({ page: "/", message: "x".repeat(9000) }),
    ],
    [201, 201, 400, 400, 400, 400, 403, 413],
  );
  const flood = [];
  for (let i = 0; i < 12; i++) flood.push(await post({ page: "/", message: "again" }, {}, "198.51.100.91"));
  assert.ok(flood.includes(429));
});
test("visits from other countries are counted once more", () => {
  const req = (country, ua = "Chrome") => ({ cf: { country }, headers: new Headers({ "user-agent": ua }) }),
    of = (r, home = "NZ") => apart(["map", "from-github"], r, home);
  assert.deepEqual(of(req("FR")), ["map", "from-github", "abroad-map", "abroad-from-github"]);
  for (const r of [
    of(req("NZ")),
    of(req("XX")),
    of(req("T1")),
    of(req(undefined)),
    of(req("FR", "HeadlessChrome/140")),
    of(req("FR"), ""),
  ])
    assert.deepEqual(r, ["map", "from-github"]);
});
test("every page in the sitemap answers, names itself as canonical and may be indexed", async () => {
  const site = "https://machcone.taiwancapex.com",
    urls = [...(await (await fetch(base + "/sitemap.xml")).text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.equal(urls.length, 7);
  const front = await (await fetch(base + "/")).text();
  assert.match(await (await fetch(base + "/robots.txt")).text(), /Sitemap: https:/);
  for (const u of urls) {
    if (u !== site + "/") assert.ok(front.includes(`href="${u.slice(site.length)}"`), u);
    const r = await fetch(u.replace(site, base), { redirect: "manual" }),
      page = await r.text();
    assert.equal(r.status, 200, u);
    assert.ok(page.includes(`<link rel="canonical" href="${u}">`), u);
    assert.doesNotMatch(page, /noindex/);
    assert.match(page, /name="description"/);
    for (const [, j] of page.matchAll(/ld\+json">(.*?)<\/script>/g)) JSON.parse(j);
  }
});
test("opting out needs the owner's gist, and an old gist never works again", async () => {
  const out = (u, action) => call("/api/opt-out", { u, action }, { ip: "198.51.100.7" }),
    map = () => call("/api/map", { u: "alice" }, { ip: "198.51.100.70" });
  assert.equal((await out("alice", "remove"))[0], 409);
  assert.equal((await look("alice"))[0], 200);
  assert.equal((await out("alice", "constructor"))[0], 400);
  assert.equal((await out("ghost", "remove"))[0], 404);
  gists.alice = [
    [5, "machcone-remove.txt"],
    [3, "machcone-allow.txt"],
  ];
  assert.equal((await out("alice", "allow"))[0], 409);
  assert.equal((await out("alice", "remove"))[0], 200);
  assert.equal((await look("Alice"))[0], 410);
  assert.doesNotMatch(await (await fetch(base + "/u/alice")).text(), /alice0/);
  assert.doesNotMatch(await (await fetch(base + "/card/alice.svg?theme=dark")).text(), /alice0/);
  assert.equal((await map())[0], 410);
  gists.alice = [[3, "machcone-allow.txt"]];
  assert.equal((await out("alice", "allow"))[0], 409);
  assert.equal((await look("alice"))[0], 410); // the newer gist was deleted
  gists.alice = [[7, "machcone-allow.txt", "machcone-remove.txt"]];
  assert.equal((await out("alice", "allow"))[0], 409);
  gists.alice = [
    [8, "machcone-allow.txt"],
    [5, "machcone-remove.txt"],
  ];
  assert.equal((await out("alice", "allow"))[0], 200);
  assert.equal((await map())[0], 202);
  assert.equal((await done("alice"))[0], 200);
});
test("the token's own account, whose gists GraphQL hides, can opt out too", async () => {
  const out = action => call("/api/opt-out", { u: "keeper", action }, { ip: "198.51.100.77" });
  const [c, d] = await out("remove");
  assert.equal(c, 409);
  assert.match(d.error, /No new public gist/);
  gists.keeper = [
    [2, "machcone-allow.txt"],
    [4, "machcone-remove.txt"],
  ];
  assert.equal((await out("remove"))[0], 200);
  assert.equal((await look("keeper"))[0], 410);
  assert.equal((await call("/api/opt-out", { u: "ghost", action: "remove" }, { ip: "198.51.100.77" }))[0], 404);
});
const project = r => call("/api/map?r=" + r, undefined, { ip: `203.1.${(turn >> 8) & 255}.${turn++ & 255}` }),
  made = async r => {
    for (let i = 0; i < 200; i++, await wait(150)) {
      const a = await project(r);
      if (a[0] !== 202) return a;
    }
    throw new Error(r + " still waits");
  };
test("a project page lists people by latest merge, also for an organisation, and its link has a preview", async () => {
  const ip = "198.51.100.90";
  assert.equal((await call("/api/map", { r: "org/lib" }, { ip }))[0], 202);
  const [c, d] = await made("Org/Lib");
  assert.equal(c, 200);
  assert.deepEqual(
    d.people.map(p => [p.login, p.prs]),
    [
      ["leaver", 1],
      ["member", 2],
    ],
  );
  assert.deepEqual([d.bots, d.unnamed, d.packages[0].total, d.owner, d.prs], [1, 1, 40, undefined, undefined]);
  const page = await (await fetch(base + "/r/org/lib")).text();
  assert.match(page, /<title>At least 2 people have merged work in org\/lib \| Machcone</);
  assert.match(page, /noindex/);
  assert.doesNotMatch(page, /canonical|og:url/);
  const card = await (
    await fetch(base + "/card/Org/lib.svg", { headers: { "cf-connecting-ip": "192.0.2.13" } })
  ).text();
  assert.match(card, /40 packages name lib as a dependency/);
  assert.match(card, /At least 2 people have merged work here/);
  assert.match(await (await fetch(base + "/card/org/unseen.svg")).text(), /no page right now/);
  const line = await fetch(base + "/badge/Org/lib.svg"),
    drawn = await line.text();
  assert.match(line.headers.get("content-type"), /svg/);
  assert.match(line.headers.get("content-security-policy"), /sandbox/);
  assert.match(drawn, />40 packages</);
  assert.match(await (await fetch(base + "/badge/org/unseen.svg")).text(), /no page yet/);
  assert.equal((await fetch(base + "/badge/org/a%22b.svg", { redirect: "manual" })).status, 302);
  assert.equal((await project("org/unseen"))[0], 404);
  for (const r of ["none", "secret"]) {
    await call("/api/map", { r: "org/" + r }, { ip });
    const [c, d] = await made("org/" + r);
    assert.equal(c, 404);
    assert.match(d.error, /no public project/);
  }
  assert.equal((await project("org"))[0], 400);
  assert.equal((await call("/api/map", { r: "org/.." }, { ip }))[0], 400);
  assert.equal((await call("/api/map", { r: "org/lib" }, { ip, headers: { origin: "https://evil.example" } }))[0], 403);
});
test("a finished map and a project page start a record that names no person", async () => {
  const ip = "198.51.100.95",
    record = (r, more = "") => fetch(`${base}/api/history?r=${r}${more}`, { headers: { "cf-connecting-ip": ip } });
  await call("/api/map", { r: "org/kept" }, { ip });
  await made("org/kept");
  const r = await record("Org/Kept"),
    d = await r.json();
  assert.equal(r.status, 200);
  assert.match(d.source, /ecosyste\.ms/);
  assert.match(d.licence, /CC BY-SA 4\.0/);
  assert.deepEqual(
    d.packages.map(k => [k.system, k.name, k.entries.length, k.entries[0].total, k.entries[0].source]),
    [["NPM", "kept", 1, 40, "ecosyste.ms"]],
  );
  assert.doesNotMatch(JSON.stringify(d), /member|leaver/);
  await call("/api/map", { u: "recmap" }, { ip });
  await done("recmap");
  assert.equal((await record("org/recmap0")).status, 200);
  const t = await record("org/kept", "&format=csv");
  assert.match(t.headers.get("content-type"), /csv/);
  assert.match(t.headers.get("content-disposition"), /machcone-org-kept\.csv/);
  assert.match(await t.text(), /"org\/kept",npm,"kept",\d{4}-\d\d-\d\d,40,ecosyste\.ms,CC BY-SA 4\.0/);
  assert.equal((await record("org/none")).status, 404);
  assert.equal((await record("a%22b/c")).status, 400);
});
test("opting out takes a person off every project page and deletes the pages of their projects", async () => {
  const ip = "198.51.100.91";
  await call("/api/map", { r: "leaver/own" }, { ip });
  assert.equal((await made("leaver/own"))[0], 200);
  gists.leaver = [[1, "machcone-remove.txt"]];
  assert.equal((await call("/api/opt-out", { u: "leaver", action: "remove" }, { ip }))[0], 200);
  const [, d] = await project("org/lib");
  assert.deepEqual(
    d.people.map(p => p.login),
    ["member"],
  );
  assert.equal(d.unnamed, 2);
  assert.doesNotMatch(JSON.stringify(d), /leaver/);
  assert.equal((await project("leaver/own"))[0], 410);
  assert.equal((await call("/api/history?r=leaver/own"))[0], 410);
  assert.equal((await call("/api/map", { r: "leaver/other" }, { ip }))[0], 410);
  await call("/api/map", { r: "org/later" }, { ip });
  assert.doesNotMatch(JSON.stringify(await made("org/later")), /"leaver"/);
});
test("a stranger cannot use the gist of an earlier opt-out", async () => {
  gists.alice = [[5, "machcone-remove.txt"]];
  assert.equal((await call("/api/opt-out", { u: "alice", action: "remove" }, { ip: "198.51.100.71" }))[0], 409);
  assert.equal((await look("alice"))[0], 200);
});
test("an organisation that shuts tokens out, or a package that deps.dev refuses, does not stop the map", async () => {
  for (const u of ["closed", "weird"]) {
    await call("/api/map", { u }, { ip: "198.51.100.72" });
    const [c, d] = await done(u);
    assert.equal(c, 200);
    assert.equal(d.projects.length, 1);
    assert.equal(d.projects[0].packages.length, 1);
  }
});
test("one IPv6 network cannot fill the queue", async () => {
  let c = 202;
  for (let i = 0; i < 26 && c === 202; i++)
    [c] = await call("/api/map", { u: "wide" + i }, { ip: "2001:db8:9:" + i.toString(16) + "::1" });
  assert.equal(c, 429);
  await done("wide24", 60000);
});
test("opting out while the map is being made leaves nothing behind", async () => {
  let go;
  hold = new Promise(r => (go = r));
  await call("/api/map", { u: "midway" }, { ip: "198.51.100.8" });
  await wait(300);
  hold = null;
  gists.midway = [[1, "machcone-remove.txt"]];
  assert.equal((await call("/api/opt-out", { u: "midway", action: "remove" }, { ip: "198.51.100.8" }))[0], 200);
  go();
  await wait(1500);
  assert.equal((await look("midway"))[0], 410);
});
test("opt-out checks are limited too", async () => {
  let c;
  for (let i = 0; i < 11; i++)
    [c] = await call("/api/opt-out", { u: "carol", action: "remove" }, { ip: "198.51.100.9" });
  assert.equal(c, 429);
});
test("pages carry the security headers", async () => {
  for (const p of ["/", "/privacy"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy"), /script-src 'self'/);
  }
});
test("a map's page starts without the introduction, and an unknown address has a page of its own", async () => {
  const html = await (await fetch(base + "/u/Alice", { headers: { "cf-connecting-ip": "198.51.100.78" } })).text();
  assert.match(html, /<section id="intro" hidden/);
  assert.match(html, /<p id="status" role="status">Reading Alice</);
  assert.match(html, /value="Alice"/);
  assert.doesNotMatch(await (await fetch(base + "/")).text(), /id="intro" hidden/);
  const lost = await fetch(base + "/no/such/page", { headers: { accept: "text/html" } });
  assert.equal(lost.status, 404);
  assert.match(await lost.text(), /There is no page here/);
  assert.match(lost.headers.get("content-security-policy") || "", /script-src/);
  const api = await fetch(base + "/api/nothing", { headers: { accept: "text/html" } });
  assert.equal(api.status, 404);
  assert.match(api.headers.get("content-type"), /json/);
});
test("a flood from one visitor is turned away", async () => {
  const all = [];
  for (let i = 0; i < 40; i++)
    all.push(
      ...(await Promise.all(
        Array.from({ length: 10 }, () => call("/api/map?u=nobody", undefined, { ip: "192.0.2.77" })),
      )),
    );
  assert.ok(all.some(r => r[0] === 429));
  assert.ok(all.some(r => r[0] === 404));
});
// Last, because GitHub rests for a minute after it.
test("checks for new merged work keep the map when GitHub does not answer", async () => {
  const ip = "198.51.100.43";
  await call("/api/map", { u: "frail" }, { ip });
  await done("frail");
  limited = 1;
  assert.equal((await call("/api/renew", { u: "frail" }, { ip }))[0], 502);
  limited = 0;
  assert.equal((await call("/api/renew", { u: "frail" }, { ip }))[0], 503);
  assert.equal((await look("frail"))[0], 200);
});

/** Makes the stored record eight days older while the Worker is stopped. Only one project is due, since a step counts a few packages and the next one is five minutes away. */
function weekLater() {
  const at = path.join(dir, "v3/do/machcone-Desk"),
    db = new DatabaseSync(
      path.join(
        at,
        readdirSync(at).find(f => /^[0-9a-f]{64}\.sqlite$/.test(f)),
      ),
    );
  db.exec(
    "UPDATE history SET day=date(day, '-8 days'); UPDATE followed SET next=CASE repo WHEN 'org/kept' THEN 1 ELSE 9e15 END; DELETE FROM meta WHERE k='recounted'",
  );
  db.close();
}
// Last, because it starts the Worker again on the same data, as a deploy that moves RULES.since does.
test(
  "after a change of what maps hold, the old map stays open and its successor costs the visitor nothing",
  { timeout: 240000 },
  async () => {
    const [, was] = await look("alice"),
      at = Date.parse(was.at);
    assert.equal(was.old, undefined);
    stop();
    await wait(2000);
    weekLater();
    await start("--var", `SINCE:${Date.now()}`);
    limited = 0;
    const ip = "198.51.100.77";
    let c, d;
    for (let i = 0; i < 10; i++) await call("/api/map", { u: "used" + i }, { ip });
    assert.equal((await call("/api/map", { u: "usedx" }, { ip }))[0], 429);
    await done("used9", 90000); // the test before lets GitHub rest for a minute
    [c, d] = await look("alice");
    assert.equal(c, 200);
    assert.equal(d.old, true);
    assert.equal(d.at, was.at);
    let go;
    hold = new Promise(r => (go = r));
    assert.equal((await call("/api/map", { u: "alice" }, { ip }))[0], 202);
    [c, d] = await look("alice");
    assert.equal(c, 200);
    assert.equal(d.old, true);
    assert.equal((await look("alice&after=" + at))[0], 202);
    hold = null;
    go();
    for (let i = 0; i < 200 && ([c, d] = await look("alice&after=" + at))[0] === 202; i++) await wait(150);
    assert.equal(c, 200);
    assert.equal(d.old, undefined);
    assert.ok(Date.parse(d.at) > at);
  },
);
test("a week later a followed package is counted again without a visitor", { timeout: 60000 }, async () => {
  let e;
  for (let i = 0; i < 100; i++, await wait(300)) {
    e = (await call("/api/history?r=org/kept", undefined, { ip: `203.2.0.${i}` }))[1].packages[0].entries;
    if (e.length > 1) break;
  }
  assert.equal(e.length, 2, log.slice(-800));
  assert.deepEqual(
    e.map(x => x.total),
    [40, 40],
  );
  assert.equal(Date.parse(e[1].day) - Date.parse(e[0].day), 8 * 864e5);
});
// Last of all, because nothing is counted for minutes after it.
test("a package without a count is left out, and a map waits when ecosyste.ms asks for it", async () => {
  const ip = "198.51.100.73";
  await call("/api/map", { u: "unknown" }, { ip });
  const [c, d] = await done("unknown");
  assert.equal(c, 200);
  assert.deepEqual(d.projects[0].packages, []);
  slow = 1;
  await call("/api/map", { u: "later" }, { ip });
  let r;
  for (let i = 0; i < 40; i++, await wait(150)) {
    r = await look("later");
    if (r[1].counting) break;
  }
  assert.equal(r[0], 202);
  assert.equal(r[1].counting, true);
  assert.equal(r[1].resting, false);
});
