// The record of dependents over time, on a real SQLite.
import test from "node:test"; import assert from "node:assert/strict"; import { DatabaseSync } from "node:sqlite";
import { TABLES, INDEX, note, due, nextDue, putOff, erase, recordOf, csv } from "../src/record.js"; import { recount } from "../src/core.js"; import { change } from "../public/words.js";
const DAY = 864e5, T = Date.parse("2026-12-30T10:00:00Z"), k = (total, version = "1.0.0", name = "lib") => ({ system: "NPM", name, total, direct: 1, version });
const open = () => { const db = new DatabaseSync(":memory:"), sql = { exec: (q, ...a) => { const s = db.prepare(q), out = s.all(...a); return { toArray: () => out }; } }; for (const t of TABLES) sql.exec(`CREATE TABLE IF NOT EXISTS ${t}`); sql.exec(INDEX); return sql; };
const totals = (sql, repo = "o/r") => (recordOf(sql, repo)[0]?.entries || []).map(e => [e.day, e.total]);

test("a package gets one entry a week, however often it is measured", () => { const sql = open();
  for (const d of [0, 0, 1, 5, 6, 7, 13]) note(sql, "O/R", [k(100 + d)], T + d * DAY); assert.deepEqual(totals(sql), [["2026-12-30", 100], ["2027-01-05", 106], ["2027-01-12", 113]]); });
test("a package that few others use is not followed, but one that is followed stays when it falls", () => { const sql = open();
  assert.equal(note(sql, "o/r", [k(9)], T), 0); assert.equal(nextDue(sql), null); note(sql, "o/r", [k(10)], T); note(sql, "o/r", [k(3)], T + 7 * DAY, true); assert.deepEqual(totals(sql).map(t => t[1]), [10, 3]); });
test("a lower count at another version is taken from the weekly count only", () => { const sql = open(), at = T + 7 * DAY; note(sql, "o/r", [k(500)], T);
  assert.equal(note(sql, "o/r", [k(20, "2.0.0")], at), 0); assert.equal(due(sql, at, 9).length, 1); assert.equal(note(sql, "o/r", [k(480, "2.0.0")], at, true), 1); assert.equal(due(sql, at, 9).length, 0); });
test("an older map adds an entry without becoming the latest one", () => { const sql = open(); note(sql, "o/r", [k(200)], T); note(sql, "o/r", [k(150)], T - 20 * DAY); assert.deepEqual(totals(sql).map(t => t[1]), [150, 200]); assert.equal(nextDue(sql), T + 7 * DAY); });
test("the most used package is counted first, and one without an answer waits", () => { const sql = open(), at = T + 8 * DAY; note(sql, "o/r", [k(50, "1", "small"), k(900, "1", "big")], T);
  assert.deepEqual(due(sql, at, 9).map(d => d.name), ["big", "small"]); putOff(sql, { repo: "o/r", system: "NPM", name: "big" }, at + DAY); assert.deepEqual(due(sql, at, 9).map(d => d.name), ["small"]); });
test("erasing an account leaves accounts with a similar name alone", () => { const sql = open(); for (const r of ["ann/x", "Ann/y", "anna/x", "a_n/x"]) note(sql, r, [k(50)], T); erase(sql, "Ann"); assert.deepEqual(["ann/x", "ann/y", "anna/x", "a_n/x"].map(r => totals(sql, r).length), [0, 0, 1, 1]); assert.equal(due(sql, T + 9 * DAY, 9).length, 2); });
test("the table quotes names and starts no formula", () => { const t = csv("o/r", [{ system: "NPM", name: '=1+"a"', entries: [{ day: "2026-12-30", total: 5, direct: 1, version: "1.0.0" }] }, { system: "NPM", name: "@o/lib", entries: [{ day: "2026-12-30", total: 5, direct: 1, version: "1.0.0" }] }]).split("\r\n");
  assert.equal(t[1], `"o/r",npm,"'=1+""a""",2026-12-30,5,1,"1.0.0"`); assert.match(t[2], /"'@o\/lib"/); assert.equal(t[0].split(",").length, 7); });
test("the words name both days and the difference", () => { const e = (day, total) => ({ day, total });
  assert.equal(change([e("2026-12-30", 1200)]), "1,200 on 30 Dec 2026, the first entry"); assert.equal(change([e("2026-12-30", 1200), e("2027-01-06", 1250)]), "1,200 on 30 Dec 2026, 1,250 on 6 Jan 2027 (+50)");
  assert.match(change([e("2026-12-30", 12), e("2027-01-06", 10)]), /\(\u22122\)$/); assert.match(change([e("2026-12-30", 12), e("2027-01-06", 12)]), /no change/); });

const deps = counts => ({ asked: [], gql: async () => null, async json(u, pick) { this.asked.push(u); const v = u.match(/versions\/([^/:]+)/)?.[1];
  if (u.endsWith(":dependents")) return counts[v] === undefined ? null : pick({ dependentCount: counts[v], directDependentCount: 1 });
  if (v) return pick({ relatedProjects: [{ relationType: "SOURCE_REPO", projectKey: { id: "github.com/o/r" } }] });
  return pick({ versions: ["3.0.0", "2.1.0", "2.0.0", "1.0.0"].map((version, i) => ({ versionKey: { version }, isDefault: !i, publishedAt: `20${20 - i}` })) }); } });
test("the weekly count also asks for the version of last time", async () => { const was = { system: "NPM", name: "lib", version: "2.0.0", total: 900 };
  assert.deepEqual(await recount(was, "o/r", deps({ "3.0.0": 60, "2.1.0": 5, "2.0.0": 880, "1.0.0": 1 })), { system: "NPM", name: "lib", total: 880, direct: 1, version: "2.0.0" });
  assert.equal(await recount(was, "o/r", deps({ "3.0.0": 60, "2.1.0": 5, "1.0.0": 1 })), null, "without that answer a lower count proves nothing");
  assert.equal((await recount(was, "o/r", deps({ "3.0.0": 950, "2.1.0": 5, "1.0.0": 1 }))).total, 950);
  assert.equal(await recount(was, "else/r", deps({ "3.0.0": 60 })), null, "the registry page names another project"); });
