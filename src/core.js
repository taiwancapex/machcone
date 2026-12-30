// Collects one GitHub account's public footprint. Pure logic; the network comes in through `net`.
//   net.gql(query, variables, pick) -> pick(data)     net.json(url, pick) -> pick(object), or null on 404
//   net.site(url, pick) -> the same for other sites that may fail; null then
//   A last argument `true` to gql marks a question the map can do without: its answer may be null.
//   "soft" in its place also gives null when GitHub cannot answer, instead of trying the whole map again.
//   net.packages(packages) -> { total, repo } for each: how many packages name it as a dependency, and the GitHub repository
//   that its registry page leads to, or null. Null for a package that is not known
//   net.allow(id) -> false for an account that asked not to be mapped
// `pick` keeps only what is needed, because the Worker stores every answer until the map is done. The same calls
// must always come in the same words: the Worker runs collect() again from the start and answers from that store.
import { fits, usedPackages, mostUsed } from "./uses.js";
import { mavenNames, pomOf } from "./maven.js";
import { SOURCE } from "./counts.js";
import { readNow, placesOf } from "./now.js";
export const LIMITS = { prs: 1000, projects: 40, own: 10, packages: 25, openings: 12, repos: 30, uses: 60 };
const DEPS = "https://api.deps.dev/v3alpha";

export const validLogin = s => /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(s) && !s.endsWith("-");
// First parts of addresses on GitHub that are pages of GitHub itself, and parts of a project's address that come after its name.
const NOBODY = new Set(
  "about api apps codespaces collections contact customer-stories enterprise events explore features issues join login logout marketplace new notifications pricing pulls search security sessions settings signup site stars topics trending orgs users sponsors".split(
    " ",
  ),
);
const WITHIN = new Set(
  "actions activity blame blob branches commit commits community compare contributors dependabot deployments discussions edit find forks graphs issues labels milestone milestones network packages projects pull pulls pulse raw releases security settings stargazers tags tree watchers wiki".split(
    " ",
  ),
);
/** Where the path of a GitHub address leads here, with or without "https://github.com/" in front. Null if it names nobody. */
export function pathFrom(path) {
  const t = path.replace(/^\/(?:https?:\/+)?(?:(?:www\.|gist\.)?github\.com(?:\/|$))?/i, "").replace(/\/$/, ""),
    full = t !== path.slice(1).replace(/\/$/, "");
  if (!t) return full ? "/" : null;
  let [own, part, page] = t.replace(/^@/, "").split("/");
  const who = part && /^(orgs|users|sponsors)$/i.test(own);
  if (who) return validLogin(part) ? `/u/${part}` : null;
  if (
    !validLogin(own) ||
    NOBODY.has(own.toLowerCase()) ||
    ["u", "r", "card", "badge", "brand", "cdn-cgi"].includes(own.toLowerCase()) ||
    (page && !WITHIN.has(page.toLowerCase()))
  )
    return null;
  part = /^\/(?:https?:\/+)?gist\./i.test(path) ? "" : part?.replace(/\.git$/i, "");
  return part && validRepo(`${own}/${part}`) ? `/r/${own}/${part}` : `/u/${own}`;
}
export const validRepo = s => {
  const [o, n, more] = s.split("/");
  return more === undefined && validLogin(o) && /^[\w.-]{1,100}$/.test(n || "") && !/^\.\.?$/.test(n);
};

export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

/** Names a repository's own manifest claims, so that a package which merely links to it is not counted. */
export function manifestNames(files, repoName) {
  const out = [],
    add = (system, name) =>
      fits(system, name) && !out.some(o => o.system === system && o.name === name) && out.push({ system, name });
  if (files.npm)
    try {
      const j = JSON.parse(files.npm);
      if (!j.private && typeof j.name === "string") add("NPM", j.name);
    } catch {}
  const inTable = (text, tables) => {
    let table = "";
    for (const line of text.split(/\r?\n/)) {
      const t = line.match(/^\s*\[([^\[\]]+)\]\s*(#.*)?$/);
      if (t) {
        table = t[1].trim();
        continue;
      }
      const n = line.match(/^\s*name\s*=\s*["']?([\w.-]+)["']?/);
      if (n && tables.includes(table)) return n[1];
    }
  };
  let py = files.py && inTable(files.py, ["project", "tool.poetry"]);
  py ||= files.cfg && inTable(files.cfg, ["metadata"]);
  if (py) add("PYPI", py);
  else if (files.setup) add("PYPI", repoName); // computed name: only the repository's own
  if (files.cargo) add("CARGO", inTable(files.cargo, ["package"]));
  return out;
}

const sameRepo = (a, b) => a?.toLowerCase() === b?.toLowerCase();
/** What GitHub calls these repositories now. A registry may still name one as it was called before it moved. */
async function currentNames(repos, net) {
  const out = new Map(),
    asked = [...new Set(repos)];
  for (let i = 0; i < asked.length; i += 50) {
    const part = asked.slice(i, i + 50);
    const fields = part.map((r, k) => {
      const [o, n] = r.split("/");
      return `r${k}:repository(owner:${JSON.stringify(o)},name:${JSON.stringify(n)}){nameWithOwner isArchived isPrivate}`;
    });
    const found =
      (await net.gql(`query{${fields.join(" ")}}`, {}, d => part.map((_, k) => d[`r${k}`] || null), true)) || [];
    part.forEach((r, k) => found[k] && out.set(r, found[k]));
  }
  return out;
}

/** Looks packages up, each with the project in `repo` that should own it. Null where the registry page does not lead to that project, or nothing is known. */
async function ownPackages(list, net, fresh = false) {
  const known = await net.packages(list, fresh),
    leadsTo = (k, i) => known[i]?.repo && sameRepo(known[i].repo, k.repo);
  const now = await currentNames(
    list.flatMap((k, i) => (known[i]?.repo && !leadsTo(k, i) ? [known[i].repo] : [])),
    net,
  );
  return list.map((k, i) =>
    leadsTo(k, i) || (known[i]?.repo && sameRepo(now.get(known[i].repo)?.nameWithOwner, k.repo))
      ? { system: k.system, name: k.name, total: known[i].total }
      : null,
  );
}

/** Counts packages of the record again, in the order of `list`. */
export const recount = (list, net) => ownPackages(list, net, true);

const JVM = `pom:object(expression:"HEAD:pom.xml"){...B} props:object(expression:"HEAD:gradle.properties"){...B} gradle:object(expression:"HEAD:build.gradle"){...B} kts:object(expression:"HEAD:build.gradle.kts"){...B}`;
const jvmTexts = o =>
  Object.fromEntries(["pom", "props", "gradle", "kts"].map(k => [k, o?.[k]?.text]).filter(e => e[1]));
const FILES = `npm:object(expression:"HEAD:package.json"){...B} py:object(expression:"HEAD:pyproject.toml"){...B}
 cfg:object(expression:"HEAD:setup.cfg"){...B} setup:object(expression:"HEAD:setup.py"){...B} cargo:object(expression:"HEAD:Cargo.toml"){...B}
 ${JVM}
 dir:object(expression:"HEAD:packages"){... on Tree{entries{name type}}}`;
const BLOB = `fragment B on Blob{text}`;
const texts = o => Object.fromEntries(["npm", "py", "cfg", "setup", "cargo"].map(k => [k, o?.[k]?.text]));

export async function packagesOf(repos, net, most = LIMITS.packages) {
  const found = new Map();
  for (let i = 0; i < repos.length; i += 4) {
    const part = repos.slice(i, i + 4);
    const q = part.map((r, k) => {
      const [o, n] = r.split("/");
      return `r${k}:repository(owner:${JSON.stringify(o)},name:${JSON.stringify(n)}){${FILES} crate:object(expression:${JSON.stringify(`HEAD:${n}/Cargo.toml`)}){...B}}`;
    }); // a Cargo workspace often keeps its main package in a folder of the same name, as serde and tokio do
    const d =
      (await net.gql(
        `query{${q.join("\n")}} ${BLOB}`,
        {},
        d =>
          part.map((r, k) => {
            const o = d[`r${k}`];
            const names = manifestNames(texts(o), r.split("/")[1]),
              inside = o?.crate?.text ? manifestNames({ cargo: o.crate.text }, "") : [];
            return {
              jvm: jvmTexts(o),
              names: [...names, ...inside.filter(c => !names.some(a => a.system === c.system && a.name === c.name))],
              dirs: (o?.dir?.entries || [])
                .filter(e => e.type === "tree" && e.name.length < 100)
                .map(e => e.name)
                .sort((a, b) => b.includes(r.split("/")[1]) - a.includes(r.split("/")[1]) || a.length - b.length)
                .slice(0, 60),
            };
          }),
        true,
      )) || part.map(() => ({ names: [], dirs: [], jvm: {} }));
    part.forEach((r, k) => found.set(r, d[k]));
  }
  const out = new Map();
  await pool(repos, 3, async r => {
    const o = found.get(r),
      [owner, name] = r.split("/");
    let names = [...o.names];
    for (let i = 0; i < o.dirs.length; i += 30) {
      const dirs = o.dirs.slice(i, i + 30);
      const q = dirs
        .map((d, k) => `p${k}:object(expression:${JSON.stringify(`HEAD:packages/${d}/package.json`)}){...B}`)
        .join(" ");
      names.push(
        ...((await net.gql(
          `query{repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){${q}}} ${BLOB}`,
          {},
          d => Object.values(d.repository || {}).flatMap(b => (b?.text ? manifestNames({ npm: b.text }, name) : [])),
          true,
        )) || []),
      );
    }
    if (Object.keys(o.jvm).length) {
      const listed =
        (await net.json(`${DEPS}/projects/${encodeURIComponent("github.com/" + r)}:packageversions`, j => {
          const c = new Map();
          for (const v of j.versions || [])
            if (v.versionKey?.system === "MAVEN") c.set(v.versionKey.name, (c.get(v.versionKey.name) || 0) + 1);
          return [...c].slice(0, 200);
        })) || [];
      names.unshift(...mavenNames(o.jvm, r, listed, most > LIMITS.packages ? 8 : 3));
    }
    out.set(r, names.slice(0, most));
  });
  // All packages are looked up with one question, or a few, since the hourly number of questions is small.
  const claimed = [...out].flatMap(([repo, names]) => names.map(k => ({ ...k, repo }))),
    owned = await ownPackages(claimed, net);
  for (const r of repos)
    out.set(
      r,
      owned.filter((k, i) => k && claimed[i].repo === r).sort((a, b) => b.total - a.total),
    );
  return out;
}

const SKIP =
  /wont.?fix|invalid|duplicate|blocked|stale|on.?hold|discussion|question|needs?.(info|repro|triage)|declined/i;
const ASKED =
    '"help wanted","good first issue","status: help wanted","contributions welcome","up for grabs","good first contribution","E-easy","easy","beginner friendly"',
  FIRST = /good.first|beginner|easy/i;
const ISSUE = `{nodes{... on Issue{number title url createdAt updatedAt author{login} reactions{totalCount} comments{totalCount} labels(first:12){nodes{name}}}}}`;
const open = (n, login) =>
  n?.url &&
  !(n.labels?.nodes || []).some(l => SKIP.test(l.name)) &&
  n.author?.login?.toLowerCase() !== login.toLowerCase();
async function openingsIn(projects, login, net) {
  const all = [];
  const list = projects.filter(p => !p.archived && !p.own);
  for (let i = 0; i < list.length; i += 5) {
    const part = list.slice(i, i + 5),
      base = p => `repo:${p.repo} is:issue is:open no:assignee -linked:pr`;
    const d = await net.gql(
      `query{${part
        .map(
          (p, k) => `
      h${k}:search(type:ISSUE,first:5,query:${JSON.stringify(`${base(p)} label:${ASKED} sort:reactions-desc`)})${ISSUE}
      r${k}:search(type:ISSUE,first:5,query:${JSON.stringify(`${base(p)} label:bug sort:reactions-desc`)})${ISSUE}`,
        )
        .join("")}}`,
    );
    part.forEach((p, k) => {
      const seen = new Set();
      for (const [kind, key] of [
        ["asked", "h"],
        ["bug", "r"],
      ])
        for (const n of d[key + k]?.nodes || []) {
          if (!open(n, login) || seen.has(n.url)) continue;
          if (kind === "bug" && n.reactions.totalCount < 3) continue;
          seen.add(n.url);
          all.push({
            repo: p.repo,
            number: n.number,
            title: n.title,
            url: n.url,
            created: n.createdAt,
            kind,
            reactions: n.reactions.totalCount,
            comments: n.comments.totalCount,
            yours: p.prs,
            last: p.last,
          });
        }
    });
  }
  return pickOpenings(all);
}

const same = name => name.toLowerCase().replace(/[._-]+/g, "-");
/** Work that the packages an account's own repositories use ask for help with. This needs no merged pull request. */
async function wantedIn(login, given, net, say) {
  say("Reading what the account's own projects use");
  const repos =
    (await net.gql(
      `query($l:String!){user(login:$l){repositories(first:${LIMITS.repos},privacy:PUBLIC,isFork:false,ownerAffiliations:OWNER,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{nameWithOwner
    npm:object(expression:"HEAD:package.json"){...B} py:object(expression:"HEAD:pyproject.toml"){...B} req:object(expression:"HEAD:requirements.txt"){...B} cargo:object(expression:"HEAD:Cargo.toml"){...B} ${JVM} catalog:object(expression:"HEAD:gradle/libs.versions.toml"){...B}}}}} ${BLOB}`,
      { l: login },
      d =>
        (d.user?.repositories?.nodes || []).filter(Boolean).map(r => {
          const files = Object.fromEntries(
              ["npm", "py", "req", "cargo", "pom", "gradle", "kts", "catalog"].map(k => [k, r[k]?.text]),
            ),
            name = r.nameWithOwner.split("/")[1];
          return {
            repo: r.nameWithOwner,
            uses: usedPackages(files),
            names: [
              name,
              ...manifestNames(files, name).map(n => n.name),
              ...(files.pom ? [`${pomOf(files.pom).group}:${pomOf(files.pom).artifact}`] : []),
            ],
          };
        }),
      true,
    )) || [];
  // Packages of the account's own would take the places of those that somebody else keeps up.
  const mine = new Set(repos.flatMap(r => r.names).map(same)),
    listed = repos
      .map(r => ({ repo: r.repo, uses: r.uses.filter(u => !mine.has(same(u.name))) }))
      .filter(r => r.uses.length);
  const named = mostUsed(listed, Infinity),
    packages = named.slice(0, LIMITS.uses),
    out = { repos: listed.length, named: named.length, packages: packages.length, lost: 0, openings: [], quiet: [] };
  if (!packages.length) return out;
  const homes = (await net.packages(packages)).map(k => k?.repo),
    now = await currentNames(homes.filter(Boolean), net);
  const known = new Set(given.map(p => p.repo.toLowerCase())),
    projects = new Map();
  packages.forEach((p, i) => {
    const home = now.get(homes[i]),
      repo = home?.nameWithOwner;
    if (
      !repo ||
      home.isArchived ||
      home.isPrivate ||
      known.has(repo.toLowerCase()) ||
      sameRepo(repo.split("/")[0], login)
    )
      return;
    const old = projects.get(repo);
    if (!old) projects.set(repo, { repo, package: p.name, system: p.system, by: [...p.by] });
    else for (const b of p.by) if (!old.by.includes(b)) old.by.push(b);
  });
  out.lost = packages.filter((_, i) => !homes[i]).length;
  say("Looking for work that these packages ask help with");
  const list = [...projects.values()],
    all = [];
  for (let i = 0; i < list.length; i += 5) {
    const part = list.slice(i, i + 5);
    const d = await net.gql(
      `query{${part.map((p, k) => `h${k}:search(type:ISSUE,first:8,query:${JSON.stringify(`repo:${p.repo} is:issue is:open no:assignee -linked:pr label:${ASKED} sort:updated-desc`)})${ISSUE}`).join("\n")}}`,
      {},
      d => d,
      true,
    );
    part.forEach((p, k) => {
      let n = 0;
      for (const i of d?.[`h${k}`]?.nodes || []) {
        if (n >= 2) break;
        if (!open(i, login) || Date.now() - Date.parse(i.updatedAt) > 2 * 365 * 864e5) continue;
        n++; // an older call is probably forgotten
        all.push({
          repo: p.repo,
          number: i.number,
          title: i.title,
          url: i.url,
          created: i.createdAt,
          updated: i.updatedAt,
          comments: i.comments.totalCount,
          first: i.labels.nodes.some(l => FIRST.test(l.name)),
          package: p.package,
          system: p.system,
          by: p.by.slice(0, 3),
          nth: n,
        });
      }
      if (!n && d) out.quiet.push(p.repo);
    });
  }
  // One issue of every project before the second of any, so that the list shows a choice of projects.
  out.openings = all
    .sort((a, b) => a.nth - b.nth)
    .slice(0, LIMITS.openings)
    .map(({ nth, ...o }) => o);
  return out;
}

/** Projects you touched most recently come first; two issues per project at most. No score, every reason is shown. */
export function pickOpenings(all, max = LIMITS.openings) {
  const per = {},
    year = o => +o.last.slice(0, 4);
  return [...all]
    .sort(
      (a, b) =>
        year(b) - year(a) ||
        (b.kind === "asked") - (a.kind === "asked") ||
        b.reactions - a.reactions ||
        a.url.localeCompare(b.url),
    )
    .filter(o => (per[o.repo] = (per[o.repo] || 0) + 1) <= 2)
    .slice(0, max);
}

export function groupByRepo(prs) {
  const by = new Map();
  for (const p of prs) {
    const r = p.repository;
    if (!r || r.isPrivate) continue;
    let g = by.get(r.nameWithOwner);
    if (!g)
      by.set(
        r.nameWithOwner,
        (g = {
          repo: r.nameWithOwner,
          stars: r.stargazerCount,
          archived: r.isArchived,
          language: r.primaryLanguage?.name || null,
          own: false,
          prs: 0,
          merges: [],
        }),
      );
    g.prs++;
    g.merges.push({ at: p.mergedAt.slice(0, 10), title: p.title, url: p.url, add: p.additions, del: p.deletions });
  }
  for (const g of by.values()) {
    g.merges.sort((a, b) => a.at.localeCompare(b.at));
    g.first = g.merges[0].at;
    g.last = g.merges.at(-1).at;
  }
  return [...by.values()];
}
/** Half by most merged work, half by stars, so neither steady work nor one patch in a big project is missed. */
export function choose(groups, max = LIMITS.projects) {
  const a = [...groups].sort((x, y) => y.prs - x.prs || y.stars - x.stars),
    b = [...groups].sort((x, y) => y.stars - x.stars),
    out = new Set();
  for (let i = 0; i < groups.length && out.size < max; i++) {
    out.add(a[i]);
    if (out.size < max) out.add(b[i]);
  }
  return [...out];
}

/** GitHub's search for the merged public pull requests of an account in projects of others. */
export const mergedWork = login => `author:${login} type:pr is:merged is:public -user:${login}`;

export async function collect(login, net, say = () => {}) {
  if (!validLogin(login)) throw Object.assign(new Error("That is not a GitHub username."), { status: 400 });
  say("Reading the account");
  const others = mergedWork(login);
  const head = await net.gql(
    `query($l:String!,$rev:String!){user(login:$l){databaseId login name avatarUrl(size:160) createdAt
    repositories(first:${LIMITS.own},privacy:PUBLIC,isFork:false,ownerAffiliations:OWNER,orderBy:{field:STARGAZERS,direction:DESC}){nodes{nameWithOwner stargazerCount isArchived createdAt pushedAt primaryLanguage{name}}}}
    reviewed:search(type:ISSUE,first:1,query:$rev){issueCount}}`,
    { l: login, rev: `reviewed-by:${login} -author:${login} -user:${login} type:pr is:public` },
  );
  if (!head.user)
    throw Object.assign(
      new Error(
        `GitHub has no personal account named ${login}. For an organisation, enter one of its projects as owner/project.`,
      ),
      { status: 404 },
    );
  if (net.allow && !net.allow(head.user.databaseId))
    throw Object.assign(new Error("This account asked not to be mapped."), { status: 410, id: head.user.databaseId });
  say("Looking for what waits for this account");
  const now = await readNow(head.user.login, net),
    places = net.site
      ? await placesOf(head.user.databaseId, head.user.login, now?.declared || { links: [] }, net)
      : null;
  // GitHub gives up after ten seconds, and 100 large pull requests at once can take longer.
  const prs = [];
  let after = null,
    total = 0;
  do {
    say(`Reading merged pull requests (${prs.length})`);
    const d = await net.gql(
      `query($q:String!,$a:String){search(type:ISSUE,first:50,after:$a,query:$q){issueCount pageInfo{hasNextPage endCursor}
      nodes{... on PullRequest{title url mergedAt additions deletions repository{nameWithOwner stargazerCount isPrivate isArchived primaryLanguage{name}}}}}}`,
      { q: `${others} sort:created-desc`, a: after },
      undefined,
      false,
      q => q.replace(" additions deletions", ""),
    ); // counting lines is what takes GitHub longest; it gives up after about ten seconds
    total = d.search.issueCount;
    prs.push(...d.search.nodes.filter(n => n?.mergedAt));
    after = d.search.pageInfo.hasNextPage ? d.search.pageInfo.endCursor : null;
  } while (after && prs.length < LIMITS.prs);
  const groups = groupByRepo(prs),
    projects = choose(groups);
  for (const r of head.user.repositories.nodes)
    if (r?.stargazerCount > 0)
      projects.push({
        repo: r.nameWithOwner,
        stars: r.stargazerCount,
        archived: r.isArchived,
        language: r.primaryLanguage?.name || null,
        own: true,
        prs: 0,
        merges: [],
        first: r.createdAt.slice(0, 10),
        last: (r.pushedAt || r.createdAt).slice(0, 10),
      });
  say(`Measuring who depends on ${projects.length} projects`);
  const packages = await packagesOf(
    projects.map(p => p.repo),
    net,
  );
  for (const p of projects) p.packages = packages.get(p.repo) || [];
  say("Looking for open work");
  const openings = await openingsIn(projects, head.user.login, net);
  const found = await wantedIn(head.user.login, projects, net, say),
    wanted = net.cut ? null : found; // past the limit answers are missing, and "nothing found" would be wrong
  return {
    source: SOURCE,
    id: head.user.databaseId,
    login: head.user.login,
    name: head.user.name,
    avatar: head.user.avatarUrl,
    at: new Date().toISOString(),
    merged: total,
    read: prs.length,
    reviewed: head.reviewed.issueCount,
    repos: groups.length,
    projects,
    openings,
    wanted,
    waiting: now?.waiting || null,
    places,
  };
}
