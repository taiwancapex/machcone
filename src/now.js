// What waits for an account right now, and where else it publishes. Everything here is an extra: a map is complete without it.
const YEAR = 365 * 864e5,
  PR =
    "nodes{... on PullRequest{title url updatedAt createdAt author{__typename login} repository{nameWithOwner isArchived isPrivate}";
export const MOST = { list: 8, items: 3, links: 10 };

const web = u => {
  try {
    const x = new URL(u);
    return /^https?:$/.test(x.protocol) && !x.username && !x.password ? x : null;
  } catch {
    return null;
  }
};
/** Why an open pull request needs its author, in the order in which it matters. GitHub may not know yet whether there is a conflict; then nothing is said. */
export const needs = p =>
  [
    p.reviewDecision === "CHANGES_REQUESTED" && "changes",
    p.mergeable === "CONFLICTING" && "conflict",
    ["FAILURE", "ERROR"].includes(p.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state) && "checks",
    p.reviewDecision === "APPROVED" && "approved",
  ].filter(Boolean);
export function waiting(d, now = Date.now()) {
  const some = list =>
    (list?.nodes || []).filter(
      p =>
        p?.url &&
        p.repository &&
        !p.repository.isPrivate &&
        !p.repository.isArchived &&
        now - Date.parse(p.updatedAt) < YEAR,
    );
  const row = (p, more) => ({
    repo: p.repository.nameWithOwner,
    title: p.title,
    url: p.url,
    updated: p.updatedAt,
    created: p.createdAt,
    ...more,
  });
  const rank = r => ["changes", "conflict", "checks", "approved"].indexOf(r.why[0]);
  return {
    yours: some(d.mine)
      .filter(p => !p.isDraft)
      .map(p => row(p, { why: needs(p) }))
      .filter(r => r.why.length)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, MOST.list),
    reviews: some(d.asked)
      .slice(0, MOST.list)
      .map(p => row(p)),
    answers: some(d.others)
      .filter(p => p.author?.__typename !== "Bot" && !/[-_]bot$/i.test(p.author?.login || ""))
      .slice(0, MOST.list)
      .map(p => row(p)),
  };
}

/** The accounts that somebody names on their own GitHub profile. Nothing is guessed from a username that is the same elsewhere. */
export function declared(user) {
  const out = { links: [] },
    urls = [
      ...(user?.socialAccounts?.nodes || []).map(a => a?.url),
      user?.websiteUrl && (/^https?:/i.test(user.websiteUrl) ? user.websiteUrl : "https://" + user.websiteUrl),
    ];
  for (const u of urls) {
    const x = u && web(u);
    if (!x) continue;
    const host = x.hostname.replace(/^www\./, ""),
      [first] = x.pathname.split("/").filter(Boolean),
      only = x.pathname.split("/").filter(Boolean).length === 1;
    const name = only && /^[~@]?[\w.-]{1,100}$/.test(first) ? first.replace(/^[~@]/, "") : null;
    if (host === "huggingface.co" && name) out.hf ||= name;
    else if (host === "npmjs.com" && name && first[0] === "~") out.npm ||= name;
    else if (host === "gitlab.com" && name) out.gitlab ||= name;
    else if (host !== "github.com" && !out.links.some(l => l.url === x.href))
      out.links.push({ name: (host + x.pathname).replace(/\/$/, "").slice(0, 80), url: x.href });
  }
  out.links = out.links.slice(0, MOST.links);
  return out;
}

export async function readNow(login, net) {
  // Counting checks and conflicts is the slow part, so it goes first if GitHub gives up.
  return await net.gql(
    `query($l:String!,$mine:String!,$asked:String!,$others:String!){user(login:$l){websiteUrl socialAccounts(first:10){nodes{url}}}
    mine:search(type:ISSUE,first:30,query:$mine){${PR} isDraft reviewDecision mergeable commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}
    asked:search(type:ISSUE,first:10,query:$asked){${PR}}}} others:search(type:ISSUE,first:15,query:$others){${PR}}}}}`,
    {
      l: login,
      mine: `author:${login} -user:${login} is:pr is:open is:public archived:false sort:updated-desc`,
      asked: `review-requested:${login} -author:${login} is:pr is:open is:public archived:false draft:false sort:updated-desc`,
      others: `user:${login} -author:${login} -author:app/dependabot -author:app/renovate is:pr is:open is:public archived:false draft:false review:none sort:created-desc`,
    },
    d => ({ waiting: d?.mine ? waiting(d) : null, declared: declared(d?.user) }),
    "soft",
    q => q.replace(" mergeable commits(last:1){nodes{commit{statusCheckRollup{state}}}}", ""),
  );
}

const page = (s, name) =>
  ({
    "crates.io": `https://crates.io/users/${name}`,
    npm: `https://www.npmjs.com/~${name}`,
    "Hugging Face": `https://huggingface.co/${name}`,
    GitLab: `https://gitlab.com/${name}`,
  })[s];
/** What the account publishes elsewhere. `by` says how it is known to be the same person: "github" (that site signs people in with GitHub) or "profile" (they link it on GitHub). */
export async function placesOf(id, login, said, net) {
  const out = [],
    q = encodeURIComponent,
    add = (site, name, by, facts, items) =>
      out.push({ site, name, by, url: page(site, q(name)), facts, items: items.slice(0, MOST.items) }),
    list = x => (Array.isArray(x) ? x : []);
  // crates.io signs people in with GitHub, and the picture's address carries the number of the GitHub account.
  const c = await net.site(`https://crates.io/api/v1/users/${q(login)}`, j =>
    j.user?.avatar?.match(/\/u\/(\d+)/)?.[1] === String(id) ? { id: j.user.id, login: j.user.login } : null,
  );
  if (Number.isInteger(c?.id)) {
    const d = await net.site(
      `https://crates.io/api/v1/crates?user_id=${c.id}&per_page=${MOST.items}&sort=recent-downloads`,
      j => ({
        total: j.meta?.total || 0,
        items: list(j.crates).map(k => ({
          name: k.name,
          count: k.recent_downloads || 0,
          unit: "downloads in 90 days",
          url: `https://crates.io/crates/${q(k.name)}`,
        })),
      }),
    );
    if (d?.total) add("crates.io", c.login, "github", [[d.total, "crate"]], d.items);
  }
  if (said.npm) {
    const d = await net.site(`https://registry.npmjs.org/-/v1/search?text=maintainer:${q(said.npm)}&size=50`, j => ({
      total: j.total || 0,
      items: list(j.objects)
        .map(o => ({
          name: o.package?.name,
          count: o.downloads?.weekly || 0,
          unit: "downloads a week",
          url: `https://www.npmjs.com/package/${o.package?.name}`,
        }))
        .filter(i => typeof i.name === "string")
        .sort((a, b) => b.count - a.count)
        .slice(0, MOST.items),
    }));
    if (d?.total) add("npm", said.npm, "profile", [[d.total, "package"]], d.items);
  }
  if (said.hf) {
    const d = await net.site(`https://huggingface.co/api/users/${q(said.hf)}/overview`, j =>
      [
        [j.numModels || 0, "model"],
        [j.numDatasets || 0, "dataset"],
        [j.numSpaces || 0, "space"],
      ].filter(f => f[0]),
    );
    if (d?.length) {
      const m = await net.site(
        `https://huggingface.co/api/models?author=${q(said.hf)}&sort=downloads&direction=-1&limit=${MOST.items}`,
        j =>
          list(j)
            .map(k => ({
              name: k.id,
              count: k.downloads || 0,
              unit: "downloads in 30 days",
              url: `https://huggingface.co/${k.id}`,
            }))
            .filter(i => /^[\w.-]+\/[\w.-]+$/.test(i.name)),
      );
      add("Hugging Face", said.hf, "profile", d, m || []);
    }
  }
  if (said.gitlab) {
    const d = await net.site(
      `https://gitlab.com/api/v4/merge_requests?scope=all&state=merged&per_page=50&author_username=${q(said.gitlab)}`,
      j =>
        list(j)
          .map(m => ({ name: m.title, url: m.web_url, at: m.merged_at, repo: m.references?.full?.split("!")[0] }))
          .filter(
            m =>
              m.repo &&
              !m.repo.toLowerCase().startsWith(said.gitlab.toLowerCase() + "/") &&
              /^https:\/\/gitlab\.com\//.test(m.url),
          ),
    );
    if (d?.length)
      add(
        "GitLab",
        said.gitlab,
        "profile",
        [[d.length, d.length === 50 ? "recent merge request" : "merge request"]],
        d,
      );
  }
  return { sites: out, links: said.links };
}
