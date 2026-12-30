import { mavenUses } from "./maven.js";
// Which packages an account's own public repositories list, read from the manifests in their top folder.
const FITS = {
  NPM: /^(@[a-z\d~-][\w.~-]*\/)?[a-z\d_~-][\w.~-]*$/i,
  PYPI: /^[a-z\d][\w.-]*$/i,
  CARGO: /^[a-z\d][\w-]*$/i,
  MAVEN: /^[\w-]+(\.[\w-]+)*:[\w.-]+$/,
};
/** The names are strangers' text and end up in addresses, so anything a registry would refuse is dropped. */
export const fits = (system, name) => typeof name === "string" && name.length <= 214 && FITS[system].test(name);

/** Hostile files can be huge; a real list of packages is not. */
const lines = text =>
  text
    .slice(0, 300_000)
    .split(/\r?\n/)
    .filter(l => l.length < 2000);
/** A line of TOML without its comment. A # inside quotes stays. */
const bare = line => line.replace(/^((?:[^"'#]|"[^"]*"|'[^']*')*)#.*$/, "$1");
const requirement = s => (/:\/\/|\s@\s/.test(s) ? null : s.match(/^\s*([A-Za-z\d][\w.-]*)/)?.[1]);

function toml(text, seen) {
  let table = "",
    list = null; // list: the key of an array that is still open
  for (const raw of lines(text)) {
    const l = bare(raw);
    let rest = l;
    if (list === null) {
      const t = l.match(/^\s*\[([^\[\]]+)\]\s*$/);
      if (t) {
        table = t[1].trim();
        seen(table);
        continue;
      }
      const kv = l.match(/^\s*("[^"]+"|'[^']+'|[\w.-]+)\s*=\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].replace(/^["']|["']$/g, "");
      if (!kv[2].startsWith("[")) {
        seen(table, key, kv[2]);
        continue;
      }
      list = key;
      rest = kv[2].slice(1);
    }
    for (const q of rest.matchAll(/"([^"]*)"|'([^']*)'/g)) seen(table, list, null, q[1] ?? q[2]);
    if (rest.replace(/"[^"]*"|'[^']*'/g, "").includes("]")) list = null;
  }
}

/** [{ system, name, dev }] for one repository. `dev` marks what only its developers need. */
export function usedPackages({ npm, py, req, cargo, ...jvm }) {
  const out = new Map(),
    add = (system, name, dev) => {
      if (!fits(system, name)) return;
      const k = `${system} ${name.toLowerCase()}`,
        old = out.get(k);
      if (!old) out.set(k, { system, name, dev });
      else old.dev &&= dev;
    };
  if (npm)
    try {
      const j = JSON.parse(npm);
      for (const [part, dev] of [
        ["dependencies", false],
        ["peerDependencies", false],
        ["optionalDependencies", false],
        ["devDependencies", true],
      ])
        for (const [name, v] of Object.entries(j?.[part] || {}))
          if (
            typeof v === "string" &&
            !/^(file|link|portal|workspace|npm|git|github|https?)[:+]|\//.test(v) &&
            !name.startsWith("@types/")
          )
            add("NPM", name, dev);
    } catch {}
  if (req) for (const l of lines(req)) if (!/^\s*[-#]/.test(l)) add("PYPI", requirement(l), false);
  if (py)
    toml(py, (table, key, value, item) => {
      if (item !== undefined && item !== null) {
        const main = table === "project" && key === "dependencies";
        if (main || table === "project.optional-dependencies" || table === "dependency-groups")
          add("PYPI", requirement(item), !main);
        return;
      }
      const t = table.match(/^tool\.poetry\.(?:group\.[\w-]+\.)?(dev-)?dependencies$/);
      if (t && key && key !== "python" && !/\b(path|git|url)\s*=/.test(value))
        add("PYPI", key, !!t[1] || table.includes(".group."));
    });
  if (cargo)
    toml(cargo, (table, key, value, item) => {
      const m = table.match(/^(?:workspace\.|target\..+\.)?(dev-|build-)?dependencies(?:\.([\w-]+))?$/);
      if (!m || item) return;
      if (m[2]) {
        if (key === undefined) add("CARGO", m[2], m[1] === "dev-");
        return;
      }
      if (key && !/\b(path|git|workspace)\s*=/.test(value) && !/\.workspace$/.test(key))
        add("CARGO", value.match(/\bpackage\s*=\s*"([^"]+)"/)?.[1] || key, m[1] === "dev-");
    });
  for (const [name, dev] of mavenUses(jvm)) add("MAVEN", name, dev);
  return [...out.values()];
}

/** The packages worth asking about: used by most repositories first, needed at run time before tools, and no repository takes all places. */
export function mostUsed(repos, max) {
  const all = new Map();
  repos.forEach(r =>
    r.uses.forEach((u, place) => {
      const k = `${u.system} ${u.name.toLowerCase()}`,
        a = all.get(k);
      if (!a) all.set(k, { ...u, by: [r.repo], place });
      else {
        a.by.push(r.repo);
        a.dev &&= u.dev;
        a.place = Math.min(a.place, place);
      }
    }),
  );
  return [...all.values()]
    .sort((a, b) => a.dev - b.dev || b.by.length - a.by.length || a.place - b.place || a.name.localeCompare(b.name))
    .slice(0, max);
}
