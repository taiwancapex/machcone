// The record of dependents over time, on a real SQLite.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { TABLES, INDEX, note, due, nextDue, putOff, erase, recordOf, csv } from "../src/record.js";
import { recount } from "../src/core.js";
import { change } from "../public/words.js";
const DAY = 864e5,
  T = Date.parse("2026-12-30T10:00:00Z"),
  k = (total, name = "lib") => ({ system: "NPM", name, total });
const open = () => {
  const db = new DatabaseSync(":memory:"),
    sql = {
      exec: (q, ...a) => {
        const s = db.prepare(q),
          out = s.all(...a);
        return { toArray: () => out };
      },
    };
  for (const t of TABLES) sql.exec(`CREATE TABLE IF NOT EXISTS ${t}`);
  sql.exec(INDEX);
  return sql;
};
const totals = (sql, repo = "o/r") => (recordOf(sql, repo)[0]?.entries || []).map(e => [e.day, e.total]);

test("a package gets one entry a week, however often it is measured", () => {
  const sql = open();
  for (const d of [0, 0, 1, 5, 6, 7, 13]) note(sql, "O/R", [k(100 + d)], T + d * DAY);
  assert.deepEqual(totals(sql), [
    ["2026-12-30", 100],
    ["2027-01-05", 106],
    ["2027-01-12", 113],
  ]);
});
test("a package that few others use is not followed, but one that is followed stays when it falls", () => {
  const sql = open();
  assert.equal(note(sql, "o/r", [k(9)], T), 0);
  assert.equal(nextDue(sql), null);
  note(sql, "o/r", [k(10)], T);
  note(sql, "o/r", [k(3)], T + 7 * DAY);
  assert.deepEqual(
    totals(sql).map(t => t[1]),
    [10, 3],
  );
});
test("every entry names its source", () => {
  const sql = open();
  note(sql, "o/r", [k(500)], T);
  assert.deepEqual(recordOf(sql, "o/r")[0].entries, [{ day: "2026-12-30", total: 500, source: "ecosyste.ms" }]);
});
test("an older map adds an entry without becoming the latest one", () => {
  const sql = open();
  note(sql, "o/r", [k(200)], T);
  note(sql, "o/r", [k(150)], T - 20 * DAY);
  assert.deepEqual(
    totals(sql).map(t => t[1]),
    [150, 200],
  );
  assert.equal(nextDue(sql), T + 7 * DAY);
});
test("the most used package is counted first, and one without an answer waits", () => {
  const sql = open(),
    at = T + 8 * DAY;
  note(sql, "o/r", [k(50, "small"), k(900, "big")], T);
  assert.deepEqual(
    due(sql, at, 9).map(d => d.name),
    ["big", "small"],
  );
  putOff(sql, { repo: "o/r", system: "NPM", name: "big" }, at + DAY);
  assert.deepEqual(
    due(sql, at, 9).map(d => d.name),
    ["small"],
  );
});
test("erasing an account leaves accounts with a similar name alone", () => {
  const sql = open();
  for (const r of ["ann/x", "Ann/y", "anna/x", "a_n/x"]) note(sql, r, [k(50)], T);
  erase(sql, "Ann");
  assert.deepEqual(
    ["ann/x", "ann/y", "anna/x", "a_n/x"].map(r => totals(sql, r).length),
    [0, 0, 1, 1],
  );
  assert.equal(due(sql, T + 9 * DAY, 9).length, 2);
});
test("the table quotes names and starts no formula", () => {
  const t = csv("o/r", [
    { system: "NPM", name: '=1+"a"', entries: [{ day: "2026-12-30", total: 5, source: "ecosyste.ms" }] },
    { system: "NPM", name: "@o/lib", entries: [{ day: "2026-12-30", total: 5, source: "ecosyste.ms" }] },
  ]).split("\r\n");
  assert.equal(t[1], `"o/r",npm,"'=1+""a""",2026-12-30,5,ecosyste.ms,CC BY-SA 4.0`);
  assert.match(t[2], /"'@o\/lib"/);
  assert.equal(t[0].split(",").length, 7);
});
test("the words name both days and the difference", () => {
  const e = (day, total) => ({ day, total });
  assert.equal(change([e("2026-12-30", 1200)]), "1,200 on 30 Dec 2026, the first entry");
  assert.equal(
    change([e("2026-12-30", 1200), e("2027-01-06", 1250)]),
    "1,200 on 30 Dec 2026, 1,250 on 6 Jan 2027 (+50)",
  );
  assert.match(change([e("2026-12-30", 12), e("2027-01-06", 10)]), /\(\u22122\)$/);
  assert.match(change([e("2026-12-30", 12), e("2027-01-06", 12)]), /no change/);
});

test("the weekly count keeps what has an answer and belongs to the project", async () => {
  const home = { lib: "O/R", moved: "old/r", other: "else/r" },
    asked = [];
  const net = {
    gql: async (q, v, pick) => {
      asked.push(q);
      return pick({ r0: { nameWithOwner: "o/r" }, r1: { nameWithOwner: "else/r" } });
    },
    packages: async (l, fresh) => {
      asked.push(fresh);
      return l.map(k => (k.name === "gone" ? null : { total: 880, repo: home[k.name] || null }));
    },
  };
  const row = name => ({ repo: "o/r", system: "NPM", name, total: 900 }),
    is = name => ({ system: "NPM", name, total: 880 });
  assert.deepEqual(await recount(["homeless", "gone", "moved", "other", "lib"].map(row), net), [
    null,
    null,
    is("moved"),
    null,
    is("lib"),
  ]);
  assert.equal(asked.length, 2);
  assert.equal(asked[0], true);
});
