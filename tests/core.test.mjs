import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { card } from "../src/card.js";
import { peopleIn } from "../src/project.js";
import { unitFor, loginFrom, targetFrom, projectTitle } from "../public/words.js";
import { PROBLEMS, problemsFor } from "../public/problems.js";
import { waiting, declared, placesOf } from "../src/now.js";
import { projectCard, badge } from "../src/card.js";
import { mavenNames, groupsOf, groupFits, pomOf } from "../src/maven.js";
import { purlOf, packagesIn, repoOf, idOf } from "../src/counts.js";
import { usedPackages, mostUsed } from "../src/uses.js";
import {
  validLogin,
  pathFrom,
  validRepo,
  manifestNames,
  pickOpenings,
  groupByRepo,
  choose,
  collect,
  packagesOf,
} from "../src/core.js";
test("logins cannot inject search terms", () => {
  for (const s of ["a b", "x:y", "", "-a", "a-", 'a"b']) assert.equal(validLogin(s), false, s);
  assert.ok(validLogin("taiwancapex"));
});
test("manifest names", () => {
  assert.deepEqual(manifestNames({ npm: '{"name":"chalk"}' }, "chalk"), [{ system: "NPM", name: "chalk" }]);
  assert.deepEqual(manifestNames({ npm: '{"name":"x","private":true}' }, "x"), []);
  assert.deepEqual(manifestNames({ py: '[tool.other]\nname="no"\n[project]\nname = "requests"' }, "r"), [
    { system: "PYPI", name: "requests" },
  ]);
  assert.deepEqual(manifestNames({ cargo: '[[bin]]\nname="b"\n[package]\nname="serde"' }, "r"), [
    { system: "CARGO", name: "serde" },
  ]);
  for (const name of ["\ud800", "x".repeat(300), "a/b/c", "../x", "a b"])
    assert.deepEqual(manifestNames({ npm: JSON.stringify({ name }) }, "x"), [], name);
  assert.deepEqual(manifestNames({ npm: '{"name":"@babel/core"}' }, "x"), [{ system: "NPM", name: "@babel/core" }]);
  assert.deepEqual(manifestNames({ setup: "setup(name=NAME)" }, "tool"), [{ system: "PYPI", name: "tool" }]);
});
test("the project is read from the address on a registry page", () => {
  for (const [url, repo] of [
    ["https://github.com/chalk/chalk", "chalk/chalk"],
    ["git+https://github.com/o/a.js.git", "o/a.js"],
    ["https://github.com/babel/babel/tree/main/packages/babel-core", "babel/babel"],
    ["https://gitbox.apache.org/repos/asf/commons-lang.git", null],
    ["https://github.com.evil.example/a/b", null],
    ["https://github.com/only", null],
    [null, null],
  ])
    assert.equal(repoOf(url), repo, String(url));
});
test("packages are asked for in their common form, and only the right registry counts", () => {
  assert.deepEqual(
    [
      ["NPM", "@babel/core"],
      ["NPM", "chalk"],
      ["PYPI", "Typing_Extensions"],
      ["CARGO", "serde_json"],
      ["MAVEN", "com.google.code.gson:gson"],
    ].map(([system, name]) => purlOf({ system, name })),
    [
      "pkg:npm/%40babel/core",
      "pkg:npm/chalk",
      "pkg:pypi/typing-extensions",
      "pkg:cargo/serde_json",
      "pkg:maven/com.google.code.gson/gson",
    ],
  );
  const row = (registry, name, c) => ({
      registry: { name: registry },
      name,
      dependent_packages_count: c,
      repository_url: "https://github.com/o/" + name,
    }),
    got = packagesIn([
      row("npmjs.org", "chalk", 5),
      row("mirror.example", "chalk", 9),
      row("pypi.org", "typing-extensions", 7),
      row("crates.io", "x", null),
      {},
    ]);
  assert.deepEqual(
    [...got],
    [
      ["NPM chalk", { total: 5, repo: "o/chalk" }],
      ["PYPI typing-extensions", { total: 7, repo: "o/typing-extensions" }],
    ],
  );
  assert.equal(got.get(idOf({ system: "PYPI", name: "Typing.Extensions" })).total, 7);
  assert.throws(() => packagesIn({ error: "x" }));
});
test("private repositories never appear", () => {
  const g = groupByRepo([{ mergedAt: "2026-01-01T0", repository: { nameWithOwner: "a/b", isPrivate: true } }]);
  assert.equal(g.length, 0);
});
test("choose returns each project once, up to the limit", () => {
  const g = Array.from({ length: 9 }, (_, i) => ({ repo: "r" + i, prs: i, stars: 9 - i }));
  assert.equal(new Set(choose(g, 5)).size, 5);
  assert.equal(choose(g, 40).length, 9);
});
test("at most two openings per project", () => {
  const o = (repo, n) => ({ repo, url: repo + n, last: "2026-01-01", kind: "bug", reactions: n });
  assert.deepEqual(
    pickOpenings([o("a", 1), o("a", 2), o("a", 3), o("b", 0)]).map(x => x.url),
    ["a3", "a2", "b0"],
  );
});
test("a package that does not link back is not counted, and one without an answer is left out", async () => {
  const repo = "o/lib",
    net = {
      async gql(q, v, pick = d => d) {
        return pick(await this.raw(q));
      },
      async raw(q) {
        if (q.includes("isArchived isPrivate}")) return { r0: { nameWithOwner: net.now } };
        if (q.includes("user(login"))
          return { user: { login: "me", repositories: { nodes: [] } }, reviewed: { issueCount: 0 } };
        if (q.includes("issueCount pageInfo"))
          return {
            search: {
              issueCount: 1,
              pageInfo: {},
              nodes: [
                {
                  title: "t",
                  url: "u",
                  mergedAt: "2026-01-02T00",
                  repository: { nameWithOwner: repo, stargazerCount: 1 },
                },
              ],
            },
          };
        if (q.includes("HEAD:package.json"))
          return { r0: { npm: { text: '{"name":"lib"}' }, cargo: { text: '[package]\nname="lib"' } } };
        return { h0: { nodes: [] }, r0: { nodes: [] } };
      },
      answer: 50,
      packages: async l =>
        l.map(k => net.answer && { total: net.answer, repo: k.system === "NPM" ? "O/lib" : "else/lib" }),
    };
  const d = await collect("me", net);
  assert.deepEqual(d.projects[0].packages, [{ system: "NPM", name: "lib", total: 50 }]);
  assert.equal(d.source, "ecosyste.ms");
  net.now = "o/lib";
  assert.deepEqual(
    (await collect("me", net)).projects[0].packages.map(k => k.system),
    ["NPM", "CARGO"],
    "the registry names the project as it was called before it moved",
  );
  net.answer = null;
  assert.deepEqual((await collect("me", net)).projects[0].packages, []);
});
test("a Cargo workspace is measured by the package in the folder of its name", async () => {
  const net = {
    async gql(q, v, pick) {
      assert.match(q, /HEAD:lib\/Cargo\.toml/);
      return pick({
        r0: { cargo: { text: '[workspace]\nmembers=["lib"]' }, crate: { text: '[package]\nname="lib"' } },
      });
    },
    packages: async l => l.map(() => ({ total: 70, repo: "o/lib" })),
  };
  assert.deepEqual(
    (await packagesOf(["o/lib"], net)).get("o/lib").map(p => [p.system, p.name, p.total]),
    [["CARGO", "lib", 70]],
  );
});
test("a card cannot carry markup from names", () => {
  const svg = card(
    {
      login: "x",
      name: "</text><script>\u0000\ud800",
      merged: 1,
      repos: 1,
      top: [{ name: '"><a href="x">', system: "NPM", total: 5 }],
    },
    "light",
  );
  assert.doesNotMatch(svg, /<script|<a |\u0000|\ud800/);
  assert.match(card(null, "dark"), /^<svg/);
});
test("dots stay within their number", () => {
  assert.equal(unitFor(600), 1);
  assert.equal(unitFor(601), 2);
  assert.equal(unitFor(368478), 1000);
  assert.equal(unitFor(368478, 90), 5000);
});
test("the packages a repository uses are read from its manifests", () => {
  const names = (f, k = "name") => usedPackages(f).map(u => `${u[k]}${u.dev ? "*" : ""}`);
  assert.deepEqual(
    names({
      npm: JSON.stringify({
        dependencies: { a: "^1", local: "file:../x", fork: "me/fork", ws: "workspace:*", "../x": "1" },
        devDependencies: { a: "1", b: "2", "@types/node": "1" },
      }),
    }),
    ["a", "b*"],
  );
  assert.deepEqual(names({ npm: "{" }), []);
  assert.deepEqual(names({ npm: "null" }), []);
  assert.deepEqual(names({ npm: '{"dependencies":7}' }), []);
  assert.deepEqual(
    names({
      req: "# x\nnumpy\n-r other.txt\nuvicorn[standard]>=0.2 ; python_version>'3'\ngit+https://x/y\nfoo @ https://z\n\n",
    }),
    ["numpy", "uvicorn"],
  );
  assert.deepEqual(
    names({
      py: '[build-system]\nrequires = ["setuptools>=77"]\n[project]\nname = "me"\ndependencies = [\n  "httpx[http2]>=1", # why\n  \'rich\',\n]\nkeywords = ["no"]\n[project.optional-dependencies]\ntest = ["pytest>=7"]\n[tool.poetry.dependencies]\npython = "^3"\nclick = "^8"\nmine = { path = "../m" }\n[tool.poetry.group.dev.dependencies]\nblack = "*"',
    }),
    ["httpx", "rich", "pytest*", "click", "black*"],
  );
  assert.deepEqual(
    names({
      cargo:
        '[package]\nname="me"\n[dependencies]\nserde = { version = "1", features = ["derive"] }\nmine = { path = "x" }\nother = { package = "real", version = "1" }\n[dependencies.tokio]\nversion = "1"\n[target.\'cfg(unix)\'.dependencies]\nlibc = "0.2"\n[dev-dependencies]\nproptest = "1"',
    }),
    ["serde", "real", "tokio", "libc", "proptest*"],
  );
});
test("packages used by most repositories come first, tools last", () => {
  const u = (name, dev = false) => ({ system: "NPM", name, dev });
  const m = mostUsed(
    [
      { repo: "me/a", uses: [u("x"), u("tool", true), u("y")] },
      { repo: "me/b", uses: [u("y"), u("tool", true)] },
    ],
    3,
  );
  assert.deepEqual(
    m.map(p => p.name),
    ["y", "x", "tool"],
  );
  assert.deepEqual(m[0].by, ["me/a", "me/b"]);
});
test("an account without merged work gets issues from the packages it uses", async () => {
  const issue = (n, repo, more = {}) => ({
      number: n,
      title: "t" + n,
      url: `https://github.com/${repo}/issues/${n}`,
      createdAt: "2026-01-01T0",
      updatedAt: new Date().toISOString(),
      author: { login: "x" },
      reactions: { totalCount: 0 },
      comments: { totalCount: 0 },
      labels: { nodes: [{ name: "help wanted" }] },
      ...more,
    }),
    asked = [];
  const net = {
    async gql(q, v, pick = d => d) {
      return pick(net.raw(q));
    },
    raw(q) {
      if (q.includes("PUSHED_AT"))
        return {
          user: {
            repositories: {
              nodes: [
                {
                  nameWithOwner: "me/app",
                  npm: { text: '{"dependencies":{"lib":"1","moved":"1","old":"1","own":"1","calm":"1","App":"1"}}' },
                },
              ],
            },
          },
        };
      if (q.includes("user(login"))
        return { user: { databaseId: 1, login: "me", repositories: { nodes: [] } }, reviewed: { issueCount: 0 } };
      if (q.includes("issueCount pageInfo")) return { search: { issueCount: 0, pageInfo: {}, nodes: [] } };
      if (q.includes("isArchived isPrivate"))
        return Object.fromEntries(
          [...q.matchAll(/(r\d+):repository\(owner:"(.*?)",name:"(.*?)"/g)].map(([, k, o, n]) => [
            k,
            { nameWithOwner: n === "moved" ? "new/home" : `${o}/${n}`, isArchived: n === "old" },
          ]),
        );
      return Object.fromEntries(
        [...q.matchAll(/(h\d+):search\(.*?repo:(\S+)/g)].map(([, k, r]) => {
          asked.push(r);
          return [
            k,
            {
              nodes:
                r === "o/calm"
                  ? []
                  : [
                      issue(1, r, { author: { login: "Me" } }),
                      issue(2, r, { labels: { nodes: [{ name: "help wanted" }, { name: "blocked" }] } }),
                      null,
                      issue(9, r, { updatedAt: "2017-05-01T00:00:00Z" }),
                      issue(3, r),
                      issue(4, r, { labels: { nodes: [{ name: "Good First Issue" }] } }),
                      issue(5, r),
                    ],
            },
          ];
        }),
      );
    },
    packages: async l => l.map(({ name }) => ({ total: 1, repo: `${name === "own" ? "me" : "o"}/${name}` })),
  };
  assert.equal((await collect("me", { ...net, cut: true })).wanted, null);
  asked.length = 0;
  const { wanted } = await collect("me", net);
  assert.deepEqual(asked.sort(), ["new/home", "o/calm", "o/lib"]);
  assert.deepEqual(wanted.quiet, ["o/calm"]);
  assert.equal(wanted.packages, 5);
  assert.deepEqual(
    wanted.openings.map(o => o.repo + o.number),
    ["o/lib3", "new/home3", "o/lib4", "new/home4"],
  );
  assert.equal(wanted.openings[2].first, true);
  assert.deepEqual(wanted.openings[0].by, ["me/app"]);
});
test("a map suggests one problem per registry, the most common first, and always one", () => {
  const p = (system, prs, own = false) => ({ own, prs, packages: system ? [{ system }] : [] }),
    of = d => problemsFor(d).map(x => x.system);
  assert.deepEqual(of({ projects: [p("NPM", 1), p("CARGO", 5), p("NPM", 2), p(null, 90)] }), ["CARGO", "NPM"]);
  assert.deepEqual(of({ projects: [p("PYPI", 0, true)] }), ["PYPI"]);
  assert.deepEqual(of({ projects: [], wanted: { openings: [{ system: "CARGO" }, {}] } }), ["CARGO"]);
  assert.deepEqual(of({ projects: [], wanted: null }), [null]);
  for (const x of Object.values(PROBLEMS))
    assert.match(x.url, /^https:\/\/nullcline\.taiwancapex\.com\/[a-z]+#[a-z]+$/);
});
test("a pasted address gives its username", () => {
  for (const [text, name] of [
    ["simonw", "simonw"],
    [" @simonw ", "simonw"],
    ["https://github.com/simonw", "simonw"],
    ["github.com/simonw/datasette?tab=readme", "simonw"],
    ["https://www.github.com/simonw/", "simonw"],
    ["simonw/datasette", "simonw"],
    ["https://machcone.taiwancapex.com/u/simonw", "simonw"],
    ["https://gist.github.com/simonw/abc", "simonw"],
    ["https://example.com/simonw", null],
    ["", null],
    ["a b", null],
    ["https://github.com/", null],
    ["javascript:alert(1)", null],
  ])
    assert.equal(loginFrom(text), name, text);
});
test("a typed or pasted project leads to its page, everything else to an account", () => {
  for (const [text, to] of [
    ["chalk/chalk", "chalk/chalk"],
    ["https://github.com/simonw/datasette?tab=readme", "simonw/datasette"],
    ["github.com/a/b/pull/3#x", "a/b"],
    ["git@github.com:a/b.git", "a/b"],
    ["https://github.com/a/b.git", "a/b"],
    ["https://machcone.taiwancapex.com/r/a/b.js", "a/b.js"],
    ["https://machcone.taiwancapex.com/u/simonw", "simonw"],
    ["https://machcone.taiwancapex.com/a/b", "a/b"],
    ["simonw", "simonw"],
    ["@simonw", "simonw"],
    ["https://github.com/simonw/", "simonw"],
    ["https://github.com/simonw?tab=repositories", "simonw"],
    ["https://gist.github.com/simonw/abc", "simonw"],
    ["a/..", "a"],
    ["https://example.com/simonw", null],
    ["https://example.com/a/b", null],
    ["", null],
    ["a b/c", null],
  ])
    assert.equal(targetFrom(text), to, text);
  for (const s of ["a", "a/", "a/..", "a/b/c", "-a/b", 'a/b"', "a/b c"]) assert.equal(validRepo(s), false, s);
  assert.ok(validRepo("a/.github"));
});
test("the path of a GitHub address leads to its account or project", () => {
  for (const [path, to] of [
    ["/a", "/u/a"],
    ["/@a/", "/u/a"],
    ["/a/b", "/r/a/b"],
    ["/a/b.git", "/r/a/b"],
    ["/a/b/tree/main/src/x.js", "/r/a/b"],
    ["/a/b/pull/3", "/r/a/b"],
    ["/orgs/a/repositories", "/u/a"],
    ["/sponsors/a", "/u/a"],
    ["/https://github.com/a/b", "/r/a/b"],
    ["/https:/github.com/a", "/u/a"],
    ["/github.com/a/b/issues/2", "/r/a/b"],
    ["/https://gist.github.com/a/0123abc", "/u/a"],
    ["/github.com", "/"],
    ["/", null],
    ["/a/b/c", null],
    ["/topics/rust", null],
    ["/settings", null],
    ["/orgs", null],
    ["/u", null],
    ["/r/a", null],
    ["/api/none", null],
    ["/badge/a", null],
    ["/https://example.com/a", null],
    ["/github.com.evil.example/a", null],
    ["/a.php", null],
    ["/wp-admin/x/y.php", null],
  ])
    assert.equal(pathFrom(path), to, path);
});
test("a project's people come by latest merge, without bots, deleted accounts and those who opted out", () => {
  const pr = (id, at, kind = "User") => ({
    title: "t" + at,
    url: "u",
    at: `2026-01-0${at}T00:00:00Z`,
    author: id && { kind, id, login: "p" + id, avatar: "" },
  });
  const d = peopleIn([pr(1, 1), pr(1, 3), pr(2, 4), pr(3, 5), pr(9, 6, "Bot"), pr(null, 7), pr(1, 2)], id => id !== 3);
  assert.deepEqual(
    d.people.map(p => [p.login, p.prs, p.last, p.title]),
    [
      ["p2", 1, "2026-01-04", "t4"],
      ["p1", 3, "2026-01-03", "t3"],
    ],
  );
  assert.deepEqual([d.unnamed, d.bots], [2, 1]);
  assert.deepEqual(d.people[1].days, ["2026-01-01", "2026-01-02", "2026-01-03"]);
  assert.equal(projectTitle({ ...d, repo: "o/r", read: 7, merged: 7 }), "At least 2 people have merged work in o/r");
  assert.equal(
    projectTitle({ ...d, repo: "o/r", read: 1000, merged: 7000 }),
    "2 people have work among the latest 1,000 merges in o/r",
  );
  assert.equal(
    peopleIn([
      { ...pr(1, 1), author: { kind: "User", id: 1, login: "babel-bot" } },
      { ...pr(2, 1), author: { kind: "User", id: 2, login: "abbot" } },
    ])
      .people.map(p => p.login)
      .join(),
    "abbot",
  );
});
test("the front page's examples are the accounts that are kept ready", () => {
  const page = readFileSync("public/index.html", "utf8"),
    part = page.slice(page.indexOf('class="tries"'), page.indexOf('id="any"')),
    kept = readFileSync("wrangler.jsonc", "utf8").match(/"EXAMPLES": "(.*?)"/)[1];
  assert.equal([...part.matchAll(/href="\/[ur]\/(.*?)"/g)].map(m => m[1]).join(" "), kept);
});
test("only open pull requests that need their author are listed, the most urgent first", () => {
  const now = Date.parse("2026-12-27"),
    pr = (title, more = {}) => ({
      title,
      url: "https://github.com/o/r/pull/1",
      updatedAt: "2026-12-01T00:00:00Z",
      createdAt: "2026-11-01T00:00:00Z",
      author: { __typename: "User", login: "x" },
      repository: { nameWithOwner: "o/r", isArchived: false, isPrivate: false },
      isDraft: false,
      reviewDecision: null,
      mergeable: "UNKNOWN",
      ...more,
    });
  const checks = state => ({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } });
  const w = waiting(
    {
      mine: {
        nodes: [
          pr("calm", checks("SUCCESS")),
          pr("approved", { reviewDecision: "APPROVED" }),
          pr("checks", checks("FAILURE")),
          pr("both", { mergeable: "CONFLICTING", reviewDecision: "CHANGES_REQUESTED" }),
          pr("draft", { isDraft: true, mergeable: "CONFLICTING" }),
          pr("old", { mergeable: "CONFLICTING", updatedAt: "2024-01-01T00:00:00Z" }),
          pr("secret", { mergeable: "CONFLICTING", repository: { nameWithOwner: "o/s", isPrivate: true } }),
          null,
        ],
      },
      asked: { nodes: [pr("review")] },
      others: {
        nodes: [pr("bot", { author: { __typename: "Bot", login: "b" } }), pr("person"), pr("gone", { author: null })],
      },
    },
    now,
  );
  assert.deepEqual(
    w.yours.map(p => [p.title, p.why.join()]),
    [
      ["both", "changes,conflict"],
      ["checks", "checks"],
      ["approved", "approved"],
    ],
  );
  assert.deepEqual(
    w.reviews.map(p => p.title),
    ["review"],
  );
  assert.deepEqual(
    w.answers.map(p => p.title),
    ["person", "gone"],
  );
});
test("other accounts come from the GitHub profile only, and only as web addresses", () => {
  const d = declared({
    websiteUrl: "example.com/me/",
    socialAccounts: {
      nodes: [
        "https://huggingface.co/me",
        "https://huggingface.co/me/model",
        "https://www.npmjs.com/~me",
        "https://www.npmjs.com/package",
        "https://gitlab.com/me",
        "javascript:alert(1)",
        "https://a:b@evil.example/",
        "https://github.com/bot",
        "https://gitlab.com.evil.example/x",
      ].map(url => ({ url })),
    },
  });
  assert.deepEqual([d.hf, d.npm, d.gitlab], ["me", "me", "me"]);
  assert.deepEqual(
    d.links.map(l => l.url),
    [
      "https://huggingface.co/me/model",
      "https://www.npmjs.com/package",
      "https://gitlab.com.evil.example/x",
      "https://example.com/me/",
    ],
  );
  assert.deepEqual(declared(null), { links: [] });
});
test("crates.io counts only when its picture carries the number of the GitHub account", async () => {
  const net = {
    asked: [],
    async site(u, pick) {
      this.asked.push(u);
      return pick(
        u.includes("/users/")
          ? { user: { id: 5, login: "me", avatar: "https://avatars.githubusercontent.com/u/77?v=4" } }
          : { meta: { total: 2 }, crates: [{ name: "a", recent_downloads: 9 }] },
      );
    },
  };
  assert.deepEqual((await placesOf(78, "me", { links: [] }, net)).sites, []);
  assert.equal(net.asked.length, 1);
  const [c] = (await placesOf(77, "me", { links: [] }, net)).sites;
  assert.deepEqual([c.site, c.by, c.facts, c.items[0].count], ["crates.io", "github", [[2, "crate"]], 9]);
  assert.deepEqual(
    (await placesOf(77, "me", { links: [], npm: "me", hf: "me", gitlab: "me" }, { site: async () => null })).sites,
    [],
  );
});
test("a project's card carries no markup and says when a number is a lower bound", () => {
  const svg = projectCard({ repo: "o/r", people: 2, least: true, top: { name: "<script>", total: 1 } }, "light");
  assert.doesNotMatch(svg, /<script/);
  assert.match(svg, /At least 1 package depends on/);
  assert.match(svg, /At least 2 people have merged work here/);
  assert.match(projectCard(null, "auto"), /no page right now/);
});
test("a badge says the packages, else the people, and never an exact number for a lower bound", () => {
  const top = { name: "<script>", total: 23272 },
    a = badge({ repo: "o/r", people: 2, least: true, top });
  assert.match(a, />used by</);
  assert.match(a, />23,272\+ packages</);
  assert.match(a, /At least 23,272 packages depend on &lt;script&gt;/);
  const b = badge({ source: "ecosyste.ms", people: 2, top });
  assert.match(b, />23,272 packages</);
  assert.match(b, /23,272 packages name &lt;script&gt; as a dependency/);
  assert.doesNotMatch(a, /<script/);
  assert.match(badge({ repo: "o/r", people: 1, least: false, top: null }), />1 person</);
  assert.match(badge({ repo: "o/r", people: 2, least: true, top: { ...top, total: 0 } }), />2\+ people</);
  assert.match(badge(null), /no page yet/);
});
test("a pom names its own project, not its parent's plugins or dependencies", () => {
  const pom =
    "<project><!-- <groupId>no.no</groupId> --><parent><groupId>org.up</groupId><artifactId>parent</artifactId></parent><artifactId>lib</artifactId><dependencies><dependency><groupId>x.y</groupId><artifactId>z</artifactId></dependency></dependencies><modules><module>lib-core</module><module>sub/lib-api</module></modules></project>";
  assert.deepEqual(pomOf(pom), {
    group: "org.up",
    artifact: "lib",
    packaging: "jar",
    modules: ["lib-core", "lib-api"],
  });
  assert.deepEqual(groupsOf({ gradle: "group = 'a.b'", props: "GROUP=c.d\nx=1", kts: 'group = "${x}"' }), [
    "c.d",
    "a.b",
  ]);
});
test("Maven names come from the declared group, and a stranger's republished copy is left out", () => {
  const names = (files, repo, listed, most = 9) => mavenNames(files, repo, listed, most).map(n => n.name);
  assert.deepEqual(
    names({ gradle: 'group = "org.boot"' }, "o/boot", [
      ["org.boot:boot-web", 9],
      ["org.boot:boot-bom", 9],
      ["org.boot:boot", 3],
      ["org.bootleg:boot", 99],
      ["evil.copy:boot", 50],
    ]),
    ["org.boot:boot", "org.boot:boot-web"],
  );
  assert.deepEqual(
    names({ kts: "" }, "square/okhttp", [
      ["com.huanli.okhttp3:okhttp", 2],
      ["com.squareup.okhttp3:mockwebserver", 9],
    ]),
    ["com.squareup.okhttp3:okhttp", "com.squareup.okhttp3:mockwebserver"],
  );
  assert.deepEqual(
    names({ kts: "" }, "moved/okhttp", [
      ["com.huanli.okhttp3:okhttp", 2],
      ["com.squareup.okhttp3:mockwebserver", 90],
    ]),
    ["com.squareup.okhttp3:okhttp"],
  );
  assert.deepEqual(
    names({ kts: "" }, "hibernate/hibernate-orm", [["com.copy.org.hibernat:hibernate-orm-core", 6]]),
    [],
  );
  assert.deepEqual(
    names(
      { pom: "<project><groupId>a.b</groupId><artifactId>all</artifactId><packaging>pom</packaging></project>" },
      "o/all",
      [
        ["a.b:all-cbor", 5],
        ["a.b:all", 5],
      ],
    ),
    ["a.b:all", "a.b:all-cbor"],
  );
  assert.equal(groupFits("com.copy.org.hibernate", "hibernate/orm"), false);
  assert.equal(groupFits("com.github.other.square", "square/x"), false);
  assert.equal(groupFits("io.github.square", "square/x"), true);
  assert.deepEqual(
    names({ pom: "<project><groupId>${g}</groupId><artifactId>../x</artifactId></project>" }, "o/lib", []),
    [],
  );
});
test("Maven dependencies are read from a pom, Gradle files and a version catalogue", () => {
  const of = f => usedPackages(f).map(u => u.system + " " + u.name + (u.dev ? "*" : ""));
  assert.deepEqual(
    of({
      pom: "<dependencyManagement><dependencies><dependency><groupId>m.m</groupId><artifactId>bom</artifactId></dependency></dependencies></dependencyManagement><dependencies><dependency><groupId>a.b</groupId><artifactId>c</artifactId></dependency><dependency><groupId>${p}</groupId><artifactId>x</artifactId></dependency><dependency><groupId>j</groupId><artifactId>u</artifactId><scope>test</scope></dependency></dependencies>",
    }),
    ["MAVEN a.b:c", "MAVEN j:u*"],
  );
  assert.deepEqual(
    of({
      kts: 'dependencies {\n  implementation("a.b:c:1.0")\n  testImplementation("j:u:4")\n  implementation(project(":x"))\n}',
    }),
    ["MAVEN a.b:c", "MAVEN j:u*"],
  );
  assert.deepEqual(
    of({
      catalog:
        '[libraries]\na = { module = "a.b:c", version.ref = "x" }\nb = { group = "d.e", name = "f" }\nc = "g.h:i:1.0"',
    }),
    ["MAVEN a.b:c", "MAVEN d.e:f", "MAVEN g.h:i"],
  );
});
