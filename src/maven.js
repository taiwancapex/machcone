// Maven names. A pom.xml or a Gradle file says which group a repository publishes under; which artifacts exist comes from deps.dev.
const MOST = 300_000,
  NAME = /^[\w-]+(\.[\w-]+)*:[\w.-]+$/,
  clean = x => (x || "").slice(0, MOST).replace(/<!--[\s\S]*?-->/g, "");
const tag = (x, t) => x.match(new RegExp(`<${t}>\\s*([^<\\s]+)\\s*</${t}>`))?.[1];
/** What the project itself is called, without the names of its parent, plugins and dependencies. */
export function pomOf(text) {
  const x = clean(text),
    parent = x.match(/<parent>[\s\S]*?<\/parent>/)?.[0] || "",
    own = ["parent", "dependencyManagement", "dependencies", "build", "profiles", "reporting", "modules"].reduce(
      (t, k) => t.replace(new RegExp(`<${k}>[\\s\\S]*?</${k}>`, "g"), ""),
      x,
    );
  return {
    group: tag(own, "groupId") || tag(parent, "groupId"),
    artifact: tag(own, "artifactId"),
    packaging: tag(own, "packaging") || "jar",
    modules: [...(x.match(/<modules>[\s\S]*?<\/modules>/)?.[0] || "").matchAll(/<module>\s*([^<\s]+)\s*<\/module>/g)]
      .map(m => m[1].split("/").pop())
      .slice(0, 60),
  };
}
/** The groups that the repository's own files name. */
export function groupsOf({ pom, props, gradle, kts }) {
  const out = [
    pom && pomOf(pom).group,
    props?.match(/^\s*(?:GROUP|group|groupId|mavenGroup|POM_GROUP_ID)\s*[=:]\s*([\w.-]+)\s*$/m)?.[1],
    ...[gradle, kts].map(t => t?.slice(0, MOST).match(/^\s*group\s*=?\s*["']([\w.-]+)["']/m)?.[1]),
  ];
  return [...new Set(out.filter(g => g && /^[\w-]+(\.[\w-]+)+$/.test(g)))];
}
const plain = s => s.toLowerCase().replace(/[^a-z\d]/g, ""),
  COMMON =
    /^(java|core|common|commons|tools|utils|library|android|kotlin|spring|maven|gradle|plugin|plugins|server|client|github|apache)$/;
/** Whether a group carries the name of the owner, for projects that hide their group in build code. A fork published under com.github.<somebody else> does not count. */
export function groupFits(group, repo) {
  const owner = repo.split("/")[0],
    word = plain(owner),
    host = group.match(/^(?:com|io)\.(?:github|gitlab)\.([^.]+)/);
  if (host) return plain(host[1]) === word;
  return (
    word.length > 4 &&
    !COMMON.test(word) &&
    group
      .split(".")
      .slice(0, 2)
      .some(s => plain(s).startsWith(word))
  );
}
/** Names worth measuring, the likely main one first. `listed` is what deps.dev has for the repository: [name, versions]. */
export function mavenNames(files, repo, listed, most) {
  const groups = groupsOf(files),
    total = listed.reduce((c, l) => c + l[1], 0),
    held = {},
    pom = files.pom && pomOf(files.pom),
    short = repo.split("/")[1],
    key = plain(short),
    all = new Map(listed),
    add = n => {
      if (NAME.test(n) && !all.has(n)) all.set(n, 0);
    };
  if (pom?.group) {
    if (pom.packaging !== "pom" && pom.artifact) add(`${pom.group}:${pom.artifact}`);
    const near = pom.modules.filter(m => plain(m).includes(key));
    for (const m of near.length ? near : pom.modules.slice(0, 3)) add(`${pom.group}:${m}`);
  }
  // Without a declared group and without the owner's name, as after a move to a new owner: the group that has most of what is published from here, for packages named like the project. A few versions do not count: hibernate-orm's list held only somebody else's copy.
  for (const [n, c] of listed) {
    const g = n.split(":")[0].replace(/\.samples?$/, "");
    held[g] = (held[g] || 0) + c;
  }
  const main =
      !groups.length &&
      Object.keys(held).find(
        g => held[g] > total / 2 && held[g] >= 20 && (!/^(com|io)\.(github|gitlab)\./.test(g) || groupFits(g, repo)),
      ),
    named = a => key.length > 3 && plain(a).includes(key);
  for (const g of new Set([
    ...(main ? [main] : []),
    ...groups,
    ...listed.map(l => l[0].split(":")[0]).filter(g => groupFits(g, repo)),
  ]))
    if (!(pom?.packaging === "pom" && pom.artifact === short)) add(`${g}:${short}`); // a parent pom is no library
  const size = {};
  for (const [n, c] of listed) {
    const g = n.split(":")[0];
    size[g] = (size[g] || 0) + c;
  } // the group with the most versions is the one in use
  const rank = n => {
    const a = plain(n.split(":")[1]);
    return a === key ? 0 : a === key + "core" || a === key + "api" ? 1 : a.startsWith(key) ? 2 : 3;
  };
  return [...all]
    .filter(([n]) => {
      const [g, a] = n.split(":");
      return (
        NAME.test(n) &&
        !/(^|[-.])(bom|parent|samples?|examples?|archetype|tests?|benchmarks?)$/i.test(a) &&
        !/\.(samples?|examples?)(\.|$)/i.test(g) &&
        (groups.some(d => g === d || g.startsWith(d + ".")) || groupFits(g, repo) || (g === main && named(a)))
      );
    })
    .sort(
      (a, b) =>
        rank(a[0]) - rank(b[0]) ||
        b[1] - a[1] ||
        (size[b[0].split(":")[0]] || 0) - (size[a[0].split(":")[0]] || 0) ||
        a[0].localeCompare(b[0]),
    )
    .slice(0, most)
    .map(([name]) => ({ system: "MAVEN", name }));
}
/** Maven packages that a repository's top files list: [name, only for its developers]. */
export function mavenUses({ pom, gradle, kts, catalog }) {
  const out = [];
  for (const [d] of clean(pom)
    .replace(/<(build|dependencyManagement|profiles)>[\s\S]*?<\/\1>/g, "")
    .matchAll(/<dependency>[\s\S]*?<\/dependency>/g))
    out.push([`${tag(d, "groupId")}:${tag(d, "artifactId")}`, tag(d, "scope") === "test"]);
  for (const t of [gradle, kts])
    for (const m of (t || "")
      .slice(0, MOST)
      .matchAll(
        /^\s*(\w*(?:implementation|api|compileOnly|runtimeOnly|annotationProcessor|kapt|ksp))\s*\(?\s*["']([\w.-]+:[\w.-]+)(?::[^"']*)?["']/gim,
      ))
      out.push([m[2], /^(test|androidTest)/i.test(m[1])]);
  for (const l of (catalog || "").slice(0, MOST).split(/\r?\n/)) {
    const m =
      l.match(/\bmodule\s*=\s*"([\w.-]+:[\w.-]+)"/)?.[1] ||
      (l.match(/\bgroup\s*=\s*"([\w.-]+)"/) && l.match(/\bname\s*=\s*"([\w.-]+)"/)
        ? `${l.match(/\bgroup\s*=\s*"([\w.-]+)"/)[1]}:${l.match(/\bname\s*=\s*"([\w.-]+)"/)[1]}`
        : null) ||
      l.match(/^\s*[\w-]+\s*=\s*"([\w.-]+:[\w.-]+):[^"]+"\s*$/)?.[1];
    if (m) out.push([m, false]);
  }
  return out.filter(([n]) => NAME.test(n) && !n.startsWith("undefined:") && !n.endsWith(":undefined"));
}
