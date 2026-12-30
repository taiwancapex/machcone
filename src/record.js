// The record: how many packages depended on a package, week by week. ecosyste.ms answers for today only, so a week that is not written down here cannot be asked for later.
// It holds projects and packages, never who opened a page or whose map asked. `sql` is the storage of the Desk, or anything else with exec(query, ...values).toArray().
import { SOURCE, LICENCE } from "./counts.js";
const DAY = 864e5,
  day = t => new Date(t).toISOString().slice(0, 10);
export const RECORD = {
  least: 10, // packages with fewer dependents are not followed: one more or less would look like a trend
  gap: 6, // days between two entries of a package
  week: 7 * DAY, // a followed package is counted again after this
  later: 6 * 36e5, // and after this when an answer was missing
};
export const TABLES = [
  "history(repo TEXT, system TEXT, name TEXT, day TEXT, total INTEGER, source TEXT, PRIMARY KEY(repo, system, name, day)) WITHOUT ROWID",
  // The latest entry of every package in the record, and when it is counted next.
  "followed(repo TEXT, system TEXT, name TEXT, total INTEGER, next INTEGER, PRIMARY KEY(repo, system, name)) WITHOUT ROWID",
];
export const INDEX = "CREATE INDEX IF NOT EXISTS followed_next ON followed(next)";

/** Writes down what a map, a project page or the weekly count found at time `at`. Every entry keeps its source, so that a later change of source can never pass for a change in use. */
export function note(sql, repo, packages, at) {
  const key = repo.toLowerCase();
  let wrote = 0;
  for (const { system, name, total } of packages) {
    const id = [key, system, name];
    if (
      total < RECORD.least &&
      !sql.exec("SELECT 1 FROM followed WHERE repo=? AND system=? AND name=?", ...id).toArray().length
    )
      continue;
    if (
      sql
        .exec(
          "SELECT 1 FROM history WHERE repo=? AND system=? AND name=? AND day>? AND day<? LIMIT 1",
          ...id,
          day(at - RECORD.gap * DAY),
          day(at + RECORD.gap * DAY),
        )
        .toArray().length
    )
      continue;
    const newest = !sql
      .exec("SELECT 1 FROM history WHERE repo=? AND system=? AND name=? AND day>? LIMIT 1", ...id, day(at))
      .toArray().length;
    sql.exec("INSERT INTO history VALUES(?,?,?,?,?,?)", ...id, day(at), total, SOURCE);
    wrote++;
    if (newest) sql.exec("INSERT OR REPLACE INTO followed VALUES(?,?,?,?,?)", ...id, total, at + RECORD.week);
  }
  return wrote;
}
/** The packages whose week is over, the most used first, so that these keep an unbroken record when there is more to count than time. */
export const due = (sql, now, most) =>
  sql
    .exec("SELECT repo, system, name, total FROM followed WHERE next<=? ORDER BY total DESC LIMIT ?", now, most)
    .toArray();
export const nextDue = sql => sql.exec("SELECT MIN(next) t FROM followed").toArray()[0].t;
export const putOff = (sql, k, until) =>
  sql.exec("UPDATE followed SET next=? WHERE repo=? AND system=? AND name=?", until, k.repo, k.system, k.name);
/** Deletes the record of every project of an account. */
export const erase = (sql, login) => {
  for (const t of ["history", "followed"])
    sql.exec(`DELETE FROM ${t} WHERE substr(repo,1,?)=?`, login.length + 1, login.toLowerCase() + "/");
};

/** What is known about a project: its packages, the most used first, each with its entries from the oldest on. */
export function recordOf(sql, repo) {
  const by = new Map();
  for (const h of sql
    .exec(
      "SELECT system, name, day, total, source FROM history WHERE repo=? ORDER BY system, name, day",
      repo.toLowerCase(),
    )
    .toArray()) {
    const id = `${h.system} ${h.name}`;
    if (!by.has(id)) by.set(id, { system: h.system, name: h.name, entries: [] });
    by.get(id).entries.push({ day: h.day, total: h.total, source: h.source });
  }
  return [...by.values()].sort(
    (a, b) => b.entries.at(-1).total - a.entries.at(-1).total || a.name.localeCompare(b.name),
  );
}
/** The same as a table. Names come from registries, so they are quoted, and none can start a formula in a spreadsheet. */
export function csv(repo, packages) {
  const cell = v => {
      const t = String(v);
      return `"${(/^[=+\-@\t\r]/.test(t) ? "'" : "") + t.replace(/"/g, '""')}"`;
    },
    reg = { NPM: "npm", PYPI: "pypi", CARGO: "cargo", MAVEN: "maven" };
  return (
    [
      "project,registry,package,day,direct_dependents,source,licence",
      ...packages.flatMap(k =>
        k.entries.map(e =>
          [cell(repo), reg[k.system] || cell(k.system), cell(k.name), e.day, e.total, e.source, LICENCE].join(","),
        ),
      ),
    ].join("\r\n") + "\r\n"
  );
}
