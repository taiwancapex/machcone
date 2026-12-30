// What a map says in one sentence, and how it counts dots. The page, the link preview and the README card all use this file.
export const n = x => x.toLocaleString("en-US");
export const s = (c, one, many = one + "s") => `${n(c)} ${c === 1 ? one : many}`;
/** A Maven name without its group, where a name stands in a sentence or a picture. Lists show it whole. */
export const label = k => (k.system === "MAVEN" ? k.name.split(":")[1] : k.name);
/** How many packages use one. A map without a source is from the time when deps.dev counted, users of users included, and every number was a lower bound. */
export const usedBy = (total, name, source) =>
  source
    ? `${s(total, "package names", "packages name")} ${name} as a dependency`
    : `at least ${s(total, "package depends", "packages depend")} on ${name}`;
export const big = t => t[0].toUpperCase() + t.slice(1);
export const top = p => p.packages[0],
  down = p => top(p)?.total || 0;
export const measured = d => d.projects.filter(p => p.packages.length).sort((a, b) => down(b) - down(a));
export function headline(d) {
  const shown = measured(d),
    who = d.name || d.login,
    lead = shown.find(p => !p.own) || shown[0];
  return !lead
    ? `${who} has no measurable downstream yet`
    : d.source
      ? lead.own
        ? `${label(top(lead))}, which ${who} owns, is a dependency of ${s(down(lead), "package")}`
        : `${who} has ${s(lead.prs, "pull request")} in ${label(top(lead))}, a dependency of ${s(down(lead), "package")}`
      : lead.own
        ? `At least ${s(down(lead), "package")} build on ${label(top(lead))}, which ${who} owns`
        : `${who} has ${s(lead.prs, "pull request")} in ${label(top(lead))}, which at least ${s(down(lead), "package")} depend on`;
}
export const facts = d =>
  d.merged
    ? `${s(d.merged, "public pull request")} merged into ${d.read < d.merged ? "more than " : ""}${s(d.repos, "project")} owned by others, and ${s(d.reviewed, "pull request")} reviewed there.`
    : "No public pull request has been merged into somebody else's project yet. The first one starts this map.";
/** The username in what somebody typed or pasted: a name, @name, name/project, or an address on GitHub or here. Null if there is none. */
export function loginFrom(text) {
  const t = text
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.|gist\.)?github\.com\//i, "")
    .replace(/^machcone\.taiwancapex\.com\/(u\/)?/i, "");
  const name = t.replace(/^@/, "").split(/[/?#]/)[0];
  return /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(name) && !name.endsWith("-") ? name : null;
}
/** What somebody typed or pasted into the search: "owner/project", else a username, else null. */
export function targetFrom(text) {
  const t = text
    .trim()
    .replace(/^git@github\.com:/i, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?github\.com\//i, "")
    .replace(/^machcone\.taiwancapex\.com\/(r\/)?/i, "");
  const [, owner, part] = t.match(/^@?([^/?#\s]+)\/([^/?#\s]+)/) || [],
    name = part?.replace(/\.git$/i, "");
  return name &&
    !/^(u|gist\.github\.com|machcone\.taiwancapex\.com)$/i.test(owner) &&
    loginFrom(owner) === owner &&
    /^[\w.-]{1,100}$/.test(name) &&
    !/^\.\.?$/.test(name)
    ? `${owner}/${name}`
    : loginFrom(text);
}
export const projectTitle = d => {
  const c = d.people.length,
    who = s(c, "person has", "people have");
  return !c
    ? `No merged work by a person was found in ${d.repo}`
    : d.read < d.merged
      ? `${who} work among the latest ${n(d.read)} merges in ${d.repo}`
      : `${d.unnamed ? "At least " : ""}${who} merged work in ${d.repo}`;
};
export const projectFacts = d => {
  const k = d.packages[0];
  return `${s(d.merged, "pull request")} merged${k ? `, and ${usedBy(k.total, label(k), d.source)}` : ""}.`;
};
const date = d =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
/** What the record of a package says in words: where it began, and how far it has moved since. */
export function change(entries) {
  const a = entries[0],
    b = entries.at(-1),
    by = b.total - a.total;
  if (entries.length < 2) return `${n(a.total)} on ${date(a.day)}, the first entry`;
  return `${n(a.total)} on ${date(a.day)}, ${n(b.total)} on ${date(b.day)} (${by ? (by > 0 ? "+" : "\u2212") + n(Math.abs(by)) : "no change"})`;
}
/** One dot stands for this many packages: the smallest 1, 2 or 5 times a power of ten that needs at most `most` dots. */
export function unitFor(max, most = 600) {
  for (let e = 1; ; e *= 10) for (const m of [1, 2, 5]) if (max / (m * e) <= most) return m * e;
}
