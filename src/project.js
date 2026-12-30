// Collects who contributed to one public repository and which packages depend on it. Same rules for `net` as in core.js.
import { packagesOf } from "./core.js";
import { SOURCE } from "./counts.js";
export const MOST = { prs: 1000, packages: 40 };

/** Everybody whose pull requests were merged, the latest merge first. `unnamed` counts merges by deleted accounts and by those that asked not to be shown. */
export function peopleIn(prs, allow = () => true) {
  const by = new Map();
  let unnamed = 0,
    bots = 0;
  for (const p of prs) {
    const a = p.author;
    if (a?.kind === "Bot" || /[-_]bot$/i.test(a?.login)) {
      bots++;
      continue;
    } // some projects run theirs from an ordinary account, such as babel-bot
    if (!a?.id || !allow(a.id)) {
      unnamed++;
      continue;
    }
    const o =
      by.get(a.id) ||
      by.set(a.id, { id: a.id, login: a.login, avatar: a.avatar, prs: 0, days: [], last: "" }).get(a.id);
    o.prs++;
    o.days.push(p.at.slice(0, 10));
    if (p.at > o.last) {
      o.last = p.at;
      o.title = p.title;
      o.url = p.url;
    }
  }
  return {
    people: [...by.values()]
      .sort((a, b) => b.last.localeCompare(a.last))
      .map(o => ({ ...o, last: o.last.slice(0, 10), days: o.days.sort() })),
    unnamed,
    bots,
  };
}

export async function collectProject(key, net, say = () => {}) {
  const [o, n] = key.split("/");
  say("Reading the project");
  const r = await net.gql(
    `query($o:String!,$n:String!){repository(owner:$o,name:$n){nameWithOwner description isPrivate isArchived stargazerCount createdAt primaryLanguage{name}
    owner{__typename login avatarUrl(size:160) ... on User{databaseId}} pullRequests(states:MERGED){totalCount}}}`,
    { o, n },
    d => d.repository,
  );
  if (!r || r.isPrivate) throw Object.assign(new Error(`GitHub has no public project named ${key}.`), { status: 404 });
  if (r.owner.databaseId && !net.allow(r.owner.databaseId))
    throw Object.assign(new Error("This account asked not to be mapped."), {
      status: 410,
      id: r.owner.databaseId,
      login: r.owner.login.toLowerCase(),
    });
  const prs = [];
  let after = null;
  do {
    say(`Reading merged pull requests (${prs.length})`);
    const d = await net.gql(
      `query($o:String!,$n:String!,$a:String){repository(owner:$o,name:$n){pullRequests(states:MERGED,first:100,after:$a,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor}
      nodes{title url mergedAt author{__typename login avatarUrl(size:80) ... on User{databaseId}}}}}}`,
      { o, n, a: after },
      d => ({
        next: d.repository.pullRequests.pageInfo.hasNextPage ? d.repository.pullRequests.pageInfo.endCursor : null,
        list: d.repository.pullRequests.nodes
          .filter(p => p?.mergedAt)
          .map(p => ({
            title: p.title,
            url: p.url,
            at: p.mergedAt,
            author: p.author && {
              kind: p.author.__typename,
              id: p.author.databaseId,
              login: p.author.login,
              avatar: p.author.avatarUrl,
            },
          })),
      }),
    );
    prs.push(...d.list);
    after = d.next;
  } while (after && prs.length < MOST.prs);
  say("Measuring who depends on it");
  const packages = (await packagesOf([r.nameWithOwner], net, MOST.packages)).get(r.nameWithOwner) || [];
  return {
    source: SOURCE,
    owner: r.owner.databaseId || null,
    repo: r.nameWithOwner,
    about: r.description,
    avatar: r.owner.avatarUrl,
    stars: r.stargazerCount,
    archived: r.isArchived,
    language: r.primaryLanguage?.name || null,
    at: new Date().toISOString(),
    merged: r.pullRequests.totalCount,
    read: prs.length,
    prs,
    packages,
  };
}
