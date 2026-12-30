// The API of Machcone. Pages are static assets; only the front page, /u/ and /r/ pass through this file.
import { DurableObject } from "cloudflare:workers";
import { collect, recount, mergedWork, pathFrom, validLogin, validRepo } from "./core.js";
import { collectProject, peopleIn } from "./project.js";
import { SOURCE, LICENCE, LICENCE_URL, BATCH, AGENT as COUNTS_AGENT, idOf, purlOf, packagesIn } from "./counts.js";
import { TABLES, INDEX, RECORD, note, due, nextDue, putOff, erase, recordOf, csv } from "./record.js";
import { visitor, network } from "./visitor.js";
import { card, projectCard, badge } from "./card.js";
import { picture, WIDTH, HEIGHT } from "./png.js";
import { LEFT, apart, opened } from "./count.js";
import { feedback } from "./feedback.js";
import { measured, headline, facts, top, label, projectTitle, projectFacts } from "../public/words.js";

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;
const RULES = {
  calls: 40, // outside requests per alarm; Workers Free allows 50 per invocation
  together: 3, // maps made side by side; they share the calls of one alarm, and most of a map is waiting for GitHub
  perJob: 800, // questions per map that it can do without; what is left after that is not counted, and the map says so
  recount: 5 * MIN,
  recountCalls: 20, // the weekly count of the record: one small step in this time, and only while nobody waits for a map
  counts: 240,
  recountCounts: 120, // questions to ecosyste.ms in an hour, which allows 300 to an address; the record leaves the rest to visitors
  countGap: 1000, // ms between two of them, which never run side by side: its maintainer asked for no bursts
  recountPackages: BATCH, // packages in one step of the weekly count: as many as one question holds
  rounds: 6, // alarms before a long map lets the next one go first
  queue: 200,
  perHour: 10,
  perDay: 15,
  perNetwork: 25,
  checksPerHour: 10,
  renew: 10 * MIN,
  fresh: DAY,
  cardAge: 7 * DAY,
  cardQueue: 20,
  keep: 30 * DAY,
  deps: 3 * DAY,
  failed: 10 * MIN,
  tries: 5,
  value: 1_800_000,
  countDays: 400,
  countMost: 5000,
  answer: 16_000_000,
  since: 1798643249121, // a map made before this is shown as an old one while a new one is made: move it when a map gets a new part
};
class Pause extends Error {
  stop = true;
} // this alarm has used its calls; go on in the next one
class Later extends Error {
  stop = true;
  constructor(until) {
    super("GitHub asked to wait");
    this.until = until;
  }
}
class Wait extends Error {
  stop = true;
  constructor(until) {
    super("ecosyste.ms has to wait");
    this.until = until;
  }
}
class TooLarge extends Error {}
class Busy extends Error {} // GitHub gave up on this question

const wait = ms => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : null);
const hash = async s =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
const says = (code, error, more = {}) => ({ code, body: JSON.stringify({ error, ...more }) });
const BLOCKED = "This account asked not to be mapped.";
const ORDER = { remove: "machcone-remove.txt", allow: "machcone-allow.txt" };

/** Reads an answer without letting a huge one fill the memory that all visitors share. */
async function readJson(r) {
  const parts = [],
    text = new TextDecoder();
  let size = 0;
  for await (const c of r.body || []) {
    size += c.byteLength;
    if (size > RULES.answer) throw new TooLarge("answer too large");
    parts.push(text.decode(c, { stream: true }));
  }
  return JSON.parse(parts.join("") + text.decode());
}

/** One object holds the queue, the finished maps and the accounts that opted out, so only a few maps are made at a time. */
export class Desk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.line = null;
    this.since = +(env.SINCE || RULES.since);
    for (const t of [
      "maps(login TEXT PRIMARY KEY, id INTEGER, at INTEGER, body TEXT, brief TEXT) WITHOUT ROWID",
      // The pages of projects. A key with a slash is a project, in this table and in the queue.
      "projects(repo TEXT PRIMARY KEY, owner INTEGER, at INTEGER, body TEXT) WITHOUT ROWID",
      // n names one request; turn is its place; code is set once it failed; ready is when it may be tried again
      "jobs(login TEXT PRIMARY KEY, n INTEGER, turn INTEGER, at INTEGER, say TEXT, tries INTEGER DEFAULT 0, rounds INTEGER DEFAULT 0, calls INTEGER DEFAULT 0, ready INTEGER DEFAULT 0, code INTEGER, error TEXT) WITHOUT ROWID",
      "memo(login TEXT, key TEXT, value TEXT, PRIMARY KEY(login, key)) WITHOUT ROWID",
      "deps(url TEXT PRIMARY KEY, at INTEGER, value TEXT) WITHOUT ROWID",
      "asks(kind TEXT, who TEXT, at INTEGER)",
      "days(day TEXT, what TEXT, c INTEGER, PRIMARY KEY(day, what)) WITHOUT ROWID",
      "salts(day INTEGER PRIMARY KEY, salt TEXT)",
      "meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID",
      // The date of the gist an owner last used stays after "allow", so that nobody can use an older one again.
      "owners(id INTEGER PRIMARY KEY, login TEXT, blocked INTEGER, gist TEXT)",
      ...TABLES,
    ])
      this.sql.exec(`CREATE TABLE IF NOT EXISTS ${t}`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS asks_who ON asks(who, kind, at)");
    this.sql.exec(INDEX);
    ctx.blockConcurrencyWhile(() => this.plan()); // whatever ran before has ended with the old object, so do not wait for its spare alarm
  }
  one(q, ...a) {
    return this.sql.exec(q, ...a).toArray()[0];
  }
  meta(k, v) {
    if (v === undefined) return this.one("SELECT v FROM meta WHERE k=?", k)?.v;
    this.sql.exec("INSERT OR REPLACE INTO meta VALUES(?,?)", k, String(v));
  }
  resting() {
    return +(this.meta("rest") || 0);
  }
  blocked(key) {
    return this.one("SELECT 1 FROM owners WHERE login=? AND blocked=1", key.split("/")[0]);
  }
  /** Every change to the queue goes through here, so that telling a visitor their place reads no rows. */
  jobs(q, ...a) {
    this.line = null;
    return this.sql.exec(q, ...a);
  }
  waiting() {
    return (this.line ||= this.sql
      .exec("SELECT login FROM jobs WHERE code IS NULL ORDER BY turn")
      .toArray()
      .map(j => j.login));
  }

  /** Daily totals and nothing else: no username, address or time of day. A total stops at countMost, so that a flood cannot use up the day's writes. */
  count(...what) {
    const day = new Date().toISOString().slice(0, 10);
    if (this.today !== day) {
      this.today = day;
      this.totals = Object.fromEntries(
        this.sql
          .exec("SELECT what, c FROM days WHERE day=?", day)
          .toArray()
          .map(d => [d.what, d.c]),
      );
    }
    for (const w of what) {
      if ((this.totals[w] || 0) >= RULES.countMost) continue;
      this.totals[w] = (this.totals[w] || 0) + 1;
      this.sql.exec("INSERT OR REPLACE INTO days VALUES(?,?,?)", day, w, this.totals[w]);
    }
  }
  days() {
    const out = {};
    for (const d of this.sql.exec("SELECT day, what, c FROM days ORDER BY day DESC, what LIMIT 2000").toArray())
      (out[d.day] ||= {})[d.what] = d.c;
    return {
      note: `Totals per UTC day. None goes above ${RULES.countMost}. "abroad-" counts the visits from outside the maintainers' country once more.`,
      days: out,
    };
  }

  /** What there is for an account or a project now. With `after`, a map that is not newer than that time does not count. */
  look(login, after = 0) {
    const key = login.toLowerCase(),
      now = Date.now();
    if (this.blocked(key)) return says(410, BLOCKED);
    const map = key.includes("/")
      ? this.one("SELECT body FROM projects WHERE repo=? AND at>? AND at>?", key, after, now - RULES.keep)
      : this.one(
          "SELECT body FROM maps WHERE login=? AND at>? AND at>?",
          key,
          after,
          Math.max(this.since, now - RULES.keep),
        );
    if (map) return { code: 200, body: map.body };
    const old = !after && this.outdated(key);
    if (old) return { code: 200, body: `{"old":true,${old.body.slice(1)}` };
    const job = this.one("SELECT * FROM jobs WHERE login=?", key);
    if (job?.code && job.at > now - RULES.failed) return says(job.code, job.error);
    if (job && !job.code) {
      const ahead = Math.max(0, this.waiting().indexOf(key)),
        resting = this.resting() > now;
      return {
        code: 202,
        body: JSON.stringify({
          ahead,
          say: ahead ? null : job.say,
          resting,
          counting: job.ready > now + 2 * MIN,
          wait: resting || job.ready > now + 2 * MIN ? 60 : Math.min(60, 3 + ahead * 6),
        }),
      };
    }
    return says(404, "No map yet.", { missing: true });
  }

  /** A map from before the last change of what maps hold. It stays on the page until the new one is done. */
  outdated(key) {
    return this.one("SELECT body FROM maps WHERE login=? AND at<=? AND at>?", key, this.since, Date.now() - RULES.keep);
  }

  /** The few words of a finished map for a card or a link preview. A card that is still looked at keeps its map up to date. */
  async brief(login, refresh) {
    const key = login.toLowerCase(),
      now = Date.now(),
      map = !this.blocked(key) && this.one("SELECT at, brief FROM maps WHERE login=? AND at>?", key, now - RULES.keep);
    if (!map) return null;
    if (
      refresh &&
      map.at < now - RULES.cardAge &&
      this.waiting().length < RULES.cardQueue &&
      !this.one("SELECT 1 FROM jobs WHERE login=?", key)
    ) {
      this.enqueue(key);
      await this.plan();
    }
    return map.brief;
  }
  /** The title and facts of a project's finished page, for a link preview. */
  words(repo) {
    const is = this.look(repo),
      d = is.code === 200 && JSON.parse(is.body);
    return d ? { title: projectTitle(d), facts: projectFacts(d) } : null;
  }
  /** The few words of a project's finished page for its card, which keeps that page up to date like the card of an account. */
  async projectBrief(repo) {
    const key = repo.toLowerCase(),
      is = this.look(key),
      d = is.code === 200 && JSON.parse(is.body);
    if (!d) return null;
    if (
      Date.parse(d.at) < Date.now() - RULES.cardAge &&
      this.waiting().length < RULES.cardQueue &&
      !this.one("SELECT 1 FROM jobs WHERE login=?", key)
    ) {
      this.enqueue(key);
      await this.plan();
    }
    return {
      source: d.source,
      repo: d.repo,
      people: d.people.length,
      least: d.read < d.merged || d.unnamed > 0,
      top: d.packages[0]
        ? { name: label(d.packages[0]), system: d.packages[0].system, total: d.packages[0].total }
        : null,
    };
  }
  enqueue(key) {
    const n = +(this.meta("n") || 0) + 1;
    this.meta("n", n);
    this.jobs(
      "INSERT OR REPLACE INTO jobs(login,n,turn,at,say) VALUES(?,?,(SELECT COALESCE(MAX(turn),0)+1 FROM jobs),?,'Starting')",
      key,
      n,
      Date.now(),
    );
  }

  /** Counts one ask and says whether it is still within the limits: [kind, address, span, most] each. */
  async spend(rules) {
    const now = Date.now(),
      day = Math.floor(now / DAY);
    this.sql.exec("INSERT OR IGNORE INTO salts VALUES(?,?)", day, crypto.randomUUID());
    const salts = this.sql
      .exec("SELECT salt FROM salts WHERE day>=? ORDER BY day DESC", day - 1)
      .toArray()
      .map(s => s.salt); // yesterday's marks still count after midnight
    const mark = Object.fromEntries(
      await Promise.all(
        [...new Set(rules.map(r => r[1]))].map(async a => [
          a,
          await Promise.all(salts.map(async s => (await hash(s + a)).slice(0, 24))),
        ]),
      ),
    );
    for (const [kind, a, span, most] of rules)
      if (
        mark[a].reduce(
          (c, who) =>
            c + this.one("SELECT COUNT(*) c FROM asks WHERE who=? AND kind=? AND at>?", who, kind, now - span).c,
          0,
        ) >= most
      )
        return false;
    for (const k of new Set(rules.map(r => r[0])))
      this.sql.exec("INSERT INTO asks VALUES(?,?,?)", k, mark[rules.find(r => r[0] === k)[1]][0], now);
    return true;
  }

  async ask(login, ip) {
    const key = login.toLowerCase(),
      since = Date.now() - RULES.fresh,
      is = this.look(login, since);
    if (is.code !== 404 || !JSON.parse(is.body).missing) return is.code === 200 ? { code: 200, body: "{}" } : is;
    return this.start(login, ip, since);
  }
  /** Puts a new map in the queue, within the visitor's limits. */
  async start(login, ip, since) {
    const key = login.toLowerCase();
    if (this.waiting().length >= RULES.queue)
      return (this.count("queue-full"), says(503, "The queue is full. Try again in an hour."));
    // Our own change made this map old, so the visitor does not pay for the new one, unless many are waiting.
    const ours = this.outdated(key) && this.waiting().length < RULES.cardQueue,
      wide = network(ip),
      rules = [
        ["map", ip, HOUR, RULES.perHour],
        ["map", ip, DAY, RULES.perDay],
        ...(wide ? [["net", wide, HOUR, RULES.perNetwork]] : []),
      ];
    if (!ours && !(await this.spend(rules))) {
      this.count("over-limit");
      await this.plan();
      return says(
        429,
        "You have asked for several new maps. Finished maps stay open; new ones are possible again in an hour.",
      );
    }
    // Another request may have come in while the address was hashed.
    if (!this.one("SELECT 1 FROM jobs WHERE login=? AND code IS NULL", key)) {
      this.enqueue(key);
      this.count("asked");
    }
    await this.plan();
    return this.look(login, since);
  }

  /** A map younger than a day is made again only if GitHub now counts other merged work than the map does. Anybody may ask, since all of it is public. */
  async renew(login, ip) {
    const key = login.toLowerCase(),
      map = this.one(
        "SELECT at, brief FROM maps WHERE login=? AND at>?",
        key,
        Math.max(this.since, Date.now() - RULES.keep),
      );
    if (!map || map.at <= Date.now() - RULES.fresh) return this.ask(login, ip);
    const is = this.look(login, map.at);
    if (is.code !== 404) return is; // opted out, being made already, or just failed
    if (this.resting() > Date.now()) return says(503, "GitHub's hourly limit is used up. Try again later.");
    const mine = await this.spend([["check", ip, HOUR, RULES.checksPerHour]]),
      first = mine && (await this.spend([["renew", `map ${key}`, RULES.renew, 1]]));
    await this.plan();
    if (!mine) return says(429, "Too many checks. Try again in an hour.");
    if (!first) return says(429, "This account was checked a few minutes ago. Try again in ten minutes.");
    let now;
    try {
      now = (
        await this.github("query($q:String!){search(type:ISSUE,first:1,query:$q){issueCount}}", { q: mergedWork(key) })
      ).search.issueCount;
    } catch (e) {
      if (e instanceof Later) this.meta("rest", Math.min(e.until, Date.now() + HOUR));
      console.error("renew check", e.message);
      return says(502, "GitHub did not answer. Try again in ten minutes.");
    }
    this.count("checked");
    if (now === JSON.parse(map.brief).merged) return { code: 200, body: JSON.stringify({ same: true }) };
    const then = this.look(login, map.at);
    return then.code === 404 ? this.start(login, ip, map.at) : then; // it may have opted out or been made meanwhile
  }

  /** The owner proves it is them with a public gist, so no sign-in and no e-mail is needed. Each gist works once, and only the newest. */
  async optOut(login, action, ip) {
    const ok = await this.spend([["check", ip, HOUR, RULES.checksPerHour]]);
    await this.plan();
    if (!ok) return says(429, "Too many checks. Try again in an hour.");
    let user;
    try {
      user =
        (
          await this.github(
            "query($l:String!){user(login:$l){databaseId login gists(first:30,privacy:PUBLIC,orderBy:{field:CREATED_AT,direction:DESC}){nodes{createdAt files(limit:20){name}}}}}",
            { l: login },
          )
        ).user || (await this.keeper(login));
    } catch (e) {
      console.error("opt-out check", e.message);
      return says(502, "GitHub did not answer. Try again in a minute.");
    }
    if (!user) return says(404, `GitHub has no personal account named ${login}.`);
    const key = user.login.toLowerCase(),
      id = user.databaseId,
      was = this.one("SELECT * FROM owners WHERE id=?", id);
    if (action === "remove" && was?.blocked) {
      this.sql.exec("UPDATE owners SET login=? WHERE id=?", key, id);
      this.forget(id, key);
      return { code: 200, body: JSON.stringify({ done: `${user.login} has already opted out.` }) };
    }
    const newest = (user.gists?.nodes || [])
      .map(g => ({ at: g?.createdAt || "", names: (g?.files || []).map(f => f?.name) }))
      .find(g => g.names.includes(ORDER.remove) || g.names.includes(ORDER.allow));
    if (newest?.names.includes(ORDER.remove) && newest.names.includes(ORDER.allow))
      return says(409, "That gist has both files. Create one with only the file you mean.");
    if (!newest?.names.includes(ORDER[action]) || (was && newest.at <= was.gist))
      return says(
        409,
        `No new public gist with a file named ${ORDER[action]} was found on ${user.login}. Each gist works once, and a new one can take a minute to appear.`,
      );
    this.sql.exec("UPDATE owners SET login='' WHERE login=? AND id<>?", key, id); // somebody else who had this name before
    this.sql.exec("INSERT OR REPLACE INTO owners VALUES(?,?,?,?)", id, key, action === "remove" ? 1 : 0, newest.at);
    if (action === "allow") {
      this.jobs("DELETE FROM jobs WHERE login=? AND code IS NOT NULL", key);
      return { code: 200, body: JSON.stringify({ done: `${user.login} can be mapped again.` }) };
    }
    this.forget(id, key);
    return {
      code: 200,
      body: JSON.stringify({ done: `The map of ${user.login} is deleted, and no new one will be made.` }),
    };
  }
  /** GraphQL hides the whole account when the token's own owner is asked for gists, since the token has no gist permission. The public list still answers. */
  async keeper(login) {
    const user = (await this.github("query($l:String!){user(login:$l){databaseId login}}", { l: login })).user;
    if (!user) return null;
    const r = await fetch(new URL(`/users/${user.login}/gists?per_page=30`, this.env.GITHUB_URL), {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: {
        authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        accept: "application/vnd.github+json",
        "user-agent": "machcone",
      },
    });
    const list = r.ok ? await readJson(r) : null;
    if (!Array.isArray(list)) throw new Error(`GitHub's gist list answered ${r.status}`);
    const nodes = list
      .filter(g => g?.public)
      .map(g => ({ createdAt: g.created_at, files: Object.keys(g.files || {}).map(name => ({ name })) }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return { ...user, gists: { nodes } };
  }
  forget(id, key) {
    this.sql.exec("DELETE FROM maps WHERE id=? OR login=?", id, key);
    this.drop(key);
    erase(this.sql, key);
    this.sql.exec("DELETE FROM projects WHERE owner=? OR substr(repo,1,?)=?", id, key.length + 1, key + "/");
    for (const j of this.sql
      .exec("SELECT login FROM jobs WHERE substr(login,1,?)=?", key.length + 1, key + "/")
      .toArray())
      this.drop(j.login);
    // On the pages of other projects only the person goes; their merges join those without a name.
    for (const p of this.sql.exec("SELECT repo, body FROM projects WHERE instr(body, ?)>0", `"id":${id},`).toArray()) {
      const d = JSON.parse(p.body),
        gone = d.people.filter(x => x.id === id);
      d.people = d.people.filter(x => x.id !== id);
      d.unnamed += gone.reduce((c, x) => c + x.prs, 0);
      this.sql.exec("UPDATE projects SET body=? WHERE repo=?", JSON.stringify(d), p.repo);
    }
  }
  drop(key) {
    this.jobs("DELETE FROM jobs WHERE login=?", key);
    this.sql.exec("DELETE FROM memo WHERE login=?", key);
  }

  /** Sets the one alarm from what is stored: the next job that may run, or cleaning up. */
  async plan() {
    const now = Date.now(),
      job = this.one("SELECT MIN(ready) t FROM jobs WHERE code IS NULL").t,
      tidy = this.one("SELECT 1 FROM asks LIMIT 1") || this.one("SELECT 1 FROM jobs LIMIT 1") ? HOUR : DAY,
      count = nextDue(this.sql) ?? Infinity;
    await this.ctx.storage.setAlarm(
      job === null
        ? Math.min(now + tidy, Math.max(count, +(this.meta("recounted") || 0) + RULES.recount, now))
        : Math.min(now + HOUR, Math.max(now, job, this.resting())),
    );
  }
  /** The examples on the front page open at once: their maps are made again every week. */
  examples() {
    const old = Date.now() - RULES.cardAge;
    if (this.waiting().length >= RULES.cardQueue) return;
    for (const u of (this.env.EXAMPLES || "").split(" ").filter(u => validLogin(u) || validRepo(u))) {
      const key = u.toLowerCase();
      if (
        !this.blocked(key) &&
        !this.one(
          "SELECT 1 FROM maps WHERE login=? AND at>? UNION ALL SELECT 1 FROM projects WHERE repo=? AND at>?",
          key,
          Math.max(old, this.since),
          key,
          old,
        ) &&
        !this.one("SELECT 1 FROM jobs WHERE login=?", key)
      )
        this.enqueue(key);
    }
  }
  tidy() {
    const now = Date.now();
    this.sql.exec("DELETE FROM maps WHERE at<?", now - RULES.keep);
    this.sql.exec("DELETE FROM projects WHERE at<?", now - RULES.keep);
    this.sql.exec("DELETE FROM deps WHERE at<?", now - RULES.deps);
    this.sql.exec("DELETE FROM asks WHERE at<?", now - DAY);
    this.sql.exec("DELETE FROM days WHERE day<?", new Date(now - RULES.countDays * DAY).toISOString().slice(0, 10));
    this.sql.exec("DELETE FROM salts WHERE day<?", Math.floor(now / DAY) - 1);
    this.jobs("DELETE FROM jobs WHERE code IS NOT NULL AND at<?", now - RULES.failed);
  }

  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 5 * MIN); // if this run is cut off
    if (Date.now() - +(this.meta("tidied") || 0) > HOUR / 2) {
      this.tidy();
      this.examples();
      this.meta("tidied", Date.now());
    }
    const now = Date.now(),
      jobs =
        this.resting() > now
          ? []
          : this.sql
              .exec("SELECT * FROM jobs WHERE code IS NULL AND ready<=? ORDER BY turn LIMIT ?", now, RULES.together)
              .toArray();
    const ends = await Promise.allSettled(jobs.map(job => this.work(job, Math.floor(RULES.calls / jobs.length)))),
      broke = ends.find(e => e.status === "rejected");
    if (broke) throw broke.reason;
    if (!this.waiting().length && Date.now() - +(this.meta("recounted") || 0) >= RULES.recount) await this.recount();
    await this.plan();
  }

  /** Adds to the record what a finished map or page found, for projects whose owner did not opt out. */
  write(repo, packages, at) {
    return this.blocked(repo.toLowerCase()) ? 0 : note(this.sql, repo, packages, at);
  }
  /** One step of the weekly count. Answers of registries are kept by address, so a step that needs more calls than it has goes on in the next. */
  async recount() {
    this.meta("recounted", Date.now());
    const list = due(this.sql, Date.now(), RULES.recountPackages);
    if (!list.length) return;
    const net = this.net("#record", () => true, 0, RULES.recountCalls);
    try {
      const found = await recount(list, net);
      list.forEach((k, i) => {
        putOff(this.sql, k, Date.now() + (found[i] ? RECORD.week : RECORD.later));
        if (found[i] && this.write(k.repo, [found[i]], Date.now())) this.count("recorded");
      });
    } catch (e) {
      net.stopped = true;
      await Promise.allSettled(net.open);
      if (e instanceof Later) this.meta("rest", Math.min(e.until, Date.now() + HOUR));
      if (e.stop) return;
      console.error("recount failed", e.message);
      for (const k of list) putOff(this.sql, k, Date.now() + RECORD.later);
    }
    this.sql.exec("DELETE FROM memo WHERE login='#record'");
  }
  /** The record of one project, for its page and for anybody who wants the numbers. */
  history(repo, table = false) {
    if (this.blocked(repo.toLowerCase())) return says(410, BLOCKED);
    const packages = recordOf(this.sql, repo);
    if (!packages.length) return says(404, "There is no record of this project yet.", { missing: true });
    return {
      code: 200,
      body: table
        ? csv(repo.toLowerCase(), packages)
        : JSON.stringify({
            project: repo.toLowerCase(),
            note: "Packages that name each one directly as a dependency in any of their releases, for development too, as counted by ecosyste.ms on each day. Packages that stopped using it stay in the count. Counts overlap, so never add them up.",
            source: `${SOURCE} (https://packages.ecosyste.ms), recorded by Machcone`,
            licence: `${LICENCE} (${LICENCE_URL})`,
            packages,
          }),
    };
  }

  async work(job, room) {
    const key = job.login,
      mine = () => this.one("SELECT 1 FROM jobs WHERE login=? AND n=? AND code IS NULL", key, job.n),
      set = (what, ...a) => this.jobs(`UPDATE jobs SET ${what} WHERE login=? AND n=?`, ...a, key, job.n);
    const fail = (code, error) => {
      this.count("failed");
      set("code=?, error=?, at=?", code, error, Date.now());
      this.sql.exec("DELETE FROM memo WHERE login=?", key);
    };
    if (job.tries >= RULES.tries)
      return fail(502, "GitHub or a site that knows the packages did not answer. Try again in ten minutes.");
    set("tries=tries+1"); // counted before the work, so that a run that is cut off cannot repeat for ever
    const net = this.net(key, mine, job.calls, room);
    const put = text => {
      if (text.length <= RULES.value) return true;
      fail(502, "There is more public work here than one map can hold.");
    };
    try {
      if (key.includes("/")) {
        const { prs, owner, ...d } = await collectProject(key, net, say => set("say=?", say)),
          text = JSON.stringify({ ...d, ...peopleIn(prs, net.allow), cut: net.cut });
        if (!put(text)) return;
        if (mine() && !(owner && !net.allow(owner))) {
          this.sql.exec("INSERT OR REPLACE INTO projects VALUES(?,?,?,?)", key, owner, Date.parse(d.at), text);
          this.count("made");
          if (!net.cut) this.write(d.repo, d.packages, Date.parse(d.at));
        }
        return this.drop(key);
      }
      const { id, ...map } = await collect(key, net, say => set("say=?", say)),
        text = JSON.stringify({ ...map, cut: net.cut });
      if (!put(text)) return;
      if (mine() && net.allow(id)) {
        this.sql.exec(
          "INSERT OR REPLACE INTO maps VALUES(?,?,?,?,?)",
          key,
          id,
          Date.parse(map.at),
          text,
          JSON.stringify(brief(map)),
        );
        this.count("made");
        if (!net.cut) for (const p of map.projects) this.write(p.repo, p.packages, Date.parse(map.at));
      } // the account may have opted out meanwhile
      this.drop(key);
    } catch (e) {
      net.stopped = true;
      await Promise.allSettled(net.open); // answers on their way are worth keeping
      if (!mine()) return void this.sql.exec("DELETE FROM memo WHERE login=?", key);
      set("calls=?", net.calls);
      if (e instanceof Later) this.meta("rest", Math.min(e.until, Date.now() + HOUR));
      if (e instanceof Pause || (e instanceof Later && net.saved)) {
        set("tries=0, rounds=rounds+1");
        if ((job.rounds + 1) % RULES.rounds === 0) set("turn=(SELECT MAX(turn)+1 FROM jobs)");
      } else if (e.status) {
        if (e.status === 410) this.sql.exec("UPDATE owners SET login=? WHERE id=?", e.login || key, e.id);
        fail(e.status, e.message);
      } else if (e instanceof Wait) set("ready=?", e.until);
      else if (!(e instanceof Later)) {
        console.error("map failed", e.message);
        set("ready=?", Date.now() + 5000 * 2 ** job.tries);
      }
    }
  }

  /** The network as collect() sees it: every answer is stored, so the next alarm goes on where this one stopped. */
  net(login, mine, calls, room) {
    let left = room;
    const flying = new Map();
    const self = {
      stopped: false,
      open: [],
      saved: 0,
      calls,
      cut: false,
      allow: id => !this.one("SELECT 1 FROM owners WHERE id=? AND blocked=1", id),
    };
    const share = (key, work) => {
      if (!flying.has(key)) {
        const p = work().finally(() => flying.delete(key));
        flying.set(key, p);
        self.open.push(p);
        p.catch(() => {});
      }
      return flying.get(key);
    };
    const spend = () => {
      if (left <= 0 || self.stopped) throw new Pause();
      left--;
      self.calls++;
    };
    const over = () => self.calls >= RULES.perJob && (self.cut = true);
    // With `lighter`, a question that GitHub gives up on is asked once more in the shorter form that lighter() makes of it.
    self.gql = async (query, variables = {}, pick = d => d, optional = false, lighter = null) => {
      const key = await hash(query + JSON.stringify(variables));
      const old = this.one("SELECT value FROM memo WHERE login=? AND key=?", login, key);
      if (old) return JSON.parse(old.value);
      if (optional && over()) return null;
      return share(key, async () => {
        spend();
        let v;
        try {
          const d = await this.github(query, variables).catch(e => {
            if (!lighter || !(e instanceof Busy)) throw e;
            spend();
            return this.github(lighter(query), variables);
          });
          v = JSON.stringify(pick(d) ?? null);
          if (v.length > RULES.value) throw new TooLarge("answer too large");
        } catch (e) {
          if (e instanceof Later || e instanceof Pause || (!(optional && e instanceof TooLarge) && optional !== "soft"))
            throw e;
          v = "null";
        }
        if (mine()) {
          this.sql.exec("INSERT OR REPLACE INTO memo VALUES(?,?,?)", login, key, v);
          self.saved++;
        }
        return JSON.parse(v);
      });
    };
    // Other sites, for one account only: kept with this map's answers, so that nothing stays once the map is done. Whatever goes wrong there, the map does without.
    self.site = async (url, pick) => {
      const old = this.one("SELECT value FROM memo WHERE login=? AND key=?", login, url);
      if (old) return JSON.parse(old.value);
      if (over()) return null;
      return share(url, async () => {
        spend();
        let v = null;
        try {
          const to = this.env.SITES_URL ? url.replace("https://", this.env.SITES_URL + "/") : url,
            r = await fetch(to, {
              redirect: "manual",
              signal: AbortSignal.timeout(10_000),
              headers: { accept: "application/json", "user-agent": "machcone (https://machcone.taiwancapex.com)" },
            });
          if (r.ok) v = pick(await readJson(r)) ?? null;
          else await r.body?.cancel();
        } catch (e) {
          console.error("other site", new URL(url).hostname, e.name);
        }
        if (mine()) {
          this.sql.exec("INSERT OR REPLACE INTO memo VALUES(?,?,?)", login, url, JSON.stringify(v));
          self.saved++;
        }
        return v;
      });
    };
    self.json = async (url, pick) => {
      const old = this.one("SELECT value FROM deps WHERE url=? AND at>?", url, Date.now() - RULES.deps);
      if (old) return JSON.parse(old.value);
      if (over()) return null;
      return share(url, async () => {
        spend();
        const r = await fetch(url.replace("https://api.deps.dev", this.env.DEPS_URL), {
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
          headers: { "user-agent": "machcone" },
        });
        // A refusal of this one address will not change; being asked to slow down or a fault over there will.
        if (r.status === 429 || r.status >= 500) {
          await r.body?.cancel();
          throw new Error(`deps.dev answered ${r.status}`);
        }
        let v = null;
        if (r.ok)
          try {
            v = pick(await readJson(r)) ?? null;
          } catch (e) {
            if (!(e instanceof TooLarge)) throw e;
          }
        else await r.body?.cancel();
        this.sql.exec("INSERT OR REPLACE INTO deps VALUES(?,?,?)", url, Date.now(), JSON.stringify(v));
        self.saved++;
        return v;
      });
    };
    // What is known about a package is kept for everybody. This is asked even past perJob: without it the map would show nothing.
    self.packages = async (packages, fresh = false) => {
      const known = new Map(),
        key = k => "package " + idOf(k);
      if (!fresh)
        for (const k of packages) {
          const old = this.one("SELECT value FROM deps WHERE url=? AND at>?", key(k), Date.now() - RULES.deps);
          if (old) known.set(key(k), JSON.parse(old.value));
        }
      const ask = [...new Map(packages.filter(k => !known.has(key(k))).map(k => [key(k), k])).values()];
      for (let i = 0; i < ask.length; i += BATCH) {
        const part = ask.slice(i, i + BATCH);
        spend();
        const found = await this.countOf(part, fresh ? RULES.recountCounts : RULES.counts);
        for (const k of part) {
          const c = found.get(idOf(k)) ?? null;
          known.set(key(k), c);
          this.sql.exec("INSERT OR REPLACE INTO deps VALUES(?,?,?)", key(k), Date.now(), JSON.stringify(c));
        }
        self.saved++;
      }
      return packages.map(k => known.get(key(k)));
    };
    return self;
  }

  /** Questions to ecosyste.ms go one after the other, also when several maps are made side by side. */
  countOf(packages, most) {
    const turn = (this.counting || Promise.resolve())
      .then(() => wait((this.counted || 0) + RULES.countGap - Date.now()))
      .then(() => this.askCounts(packages, most))
      .finally(() => {
        this.counted = Date.now();
      });
    this.counting = turn.catch(() => {});
    return turn;
  }
  /** One question, within `most` in this hour. */
  async askCounts(packages, most) {
    const now = Date.now(),
      hour = Math.floor(now / HOUR),
      rest = +(this.meta("counts-rest") || 0);
    if (rest > now) throw new Wait(rest);
    const [h, used] = (this.meta("counts") || "0 0").split(" ").map(Number),
      c = h === hour ? used : 0;
    if (c >= most) throw new Wait((hour + 1) * HOUR);
    this.meta("counts", `${hour} ${c + 1}`);
    const r = await fetch(`${this.env.COUNTS_URL}/api/v1/packages/bulk_lookup`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ purls: packages.map(purlOf), compact: true }),
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": COUNTS_AGENT },
    });
    if (r.status === 429) {
      await r.body?.cancel();
      const s = +r.headers.get("retry-after"),
        until = now + Math.min(HOUR, Math.max(3 * MIN, s > 0 ? s * 1000 : 10 * MIN));
      this.meta("counts-rest", until);
      throw new Wait(until);
    }
    if (!r.ok) {
      await r.body?.cancel();
      throw new Error(`ecosyste.ms answered ${r.status}`);
    }
    return packagesIn(await readJson(r));
  }

  async github(query, variables) {
    const r = await fetch(this.env.GITHUB_URL, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ query, variables }),
      headers: {
        authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        "content-type": "application/json",
        "user-agent": "machcone",
      },
    });
    const reset = +(r.headers.get("x-ratelimit-reset") || 0) * 1000,
      remaining = r.headers.get("x-ratelimit-remaining"),
      j = await readJson(r).catch(e => {
        if (e instanceof TooLarge) throw e;
        return null;
      });
    const errors = j?.errors || [];
    if (
      r.status === 429 ||
      (r.status === 403 &&
        (r.headers.has("retry-after") || remaining === "0" || /rate limit/i.test(j?.message || ""))) ||
      errors.some(e => e.type === "RATE_LIMITED")
    )
      throw new Later(
        Math.max(
          Date.now() + 1000 * +(r.headers.get("retry-after") || 0),
          remaining === "0" ? reset : 0,
          Date.now() + MIN,
        ),
      );
    // A missing account, a renamed repository or an organisation that shuts tokens out is an error next to usable data.
    if (!r.ok || !j?.data || errors.some(e => !["NOT_FOUND", "FORBIDDEN"].includes(e.type)))
      throw new Busy(`GitHub answered ${r.status} ${errors[0]?.type || ""}`);
    if (remaining !== null && +remaining < 100 && reset > Date.now())
      this.meta("rest", Math.min(reset, Date.now() + HOUR)); // leave room for opt-outs
    return j.data;
  }
}

const brief = d => ({
  source: d.source,
  login: d.login,
  name: d.name,
  merged: d.merged,
  repos: d.repos,
  more: d.read < d.merged,
  title: headline(d),
  facts: facts(d),
  top: measured(d)
    .slice(0, 4)
    .map(p => ({ name: label(top(p)), system: top(p).system, total: top(p).total })),
});
const parse = t => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

/** /card/<login>.svg, /card/<owner>/<project>.svg and, as one line, /badge/<owner>/<project>.svg. GitHub fetches these for everybody from a few addresses, so they are kept at the edge for an hour. */
async function cardReply(url, login, ip, env, ctx, line = false) {
  const theme = ["dark", "light"].includes(url.searchParams.get("theme")) ? url.searchParams.get("theme") : "auto",
    key = `${url.origin}/${line ? "badge" : "card"}/${login.toLowerCase()}.svg?theme=${line ? "" : theme}`;
  const kept = await caches.default.match(key);
  if (kept) return kept;
  if (!(await env.CARD_LIMITER.limit({ key: ip })).success) return new Response("Too many requests", { status: 429 });
  const desk = env.DESK.getByName("desk"),
    drawn = line
      ? badge(await desk.projectBrief(login))
      : login.includes("/")
        ? projectCard(await desk.projectBrief(login), theme)
        : card(parse(await desk.brief(login, true)), theme);
  const r = new Response(drawn, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
  ctx.waitUntil(caches.default.put(key, r.clone()));
  return r;
}
/** /card/<login>.png, for link previews. Without a finished map it is the picture of the site. */
async function pictureReply(url, login, ip, env, ctx) {
  const key = `${url.origin}/card/${login.toLowerCase()}.png`,
    kept = await caches.default.match(key);
  if (kept) return kept;
  if (!(await env.CARD_LIMITER.limit({ key: ip })).success) return new Response("Too many requests", { status: 429 });
  const b = parse(await env.DESK.getByName("desk").brief(login, false));
  if (!b)
    return new Response(null, {
      status: 302,
      headers: { location: `${url.origin}/brand/preview.png`, "cache-control": "no-store" },
    });
  const r = new Response(await picture(b), {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
  ctx.waitUntil(Promise.all([caches.default.put(key, r.clone()), env.DESK.getByName("desk").count("picture")]));
  return r;
}
/** /u/<login> and /r/<owner>/<project>: the page itself, with the map's own words for whoever previews the link. */
async function pageReply(url, login, ip, env) {
  const project = login.includes("/");
  const page = await env.ASSETS.fetch(new URL("/", url)),
    b = (await env.CARD_LIMITER.limit({ key: ip })).success
      ? project
        ? await env.DESK.getByName("desk").words(login)
        : parse(await env.DESK.getByName("desk").brief(login, false))
      : null;
  const put = (name, value) => ({
      element(e) {
        e.setAttribute(name, value);
      },
    }),
    w = new HTMLRewriter()
      .on("head", {
        element(e) {
          e.append('<meta name="robots" content="noindex">', { html: true });
        },
      })
      .on('link[rel="canonical"],meta[property="og:url"],script[type="application/ld+json"]', {
        element(e) {
          e.remove();
        },
      }) // those describe the front page
      // The page says at once what it is reading, so that the front page does not flash up first.
      .on("#intro", put("hidden", ""))
      .on("#status", {
        element(e) {
          e.removeAttribute("hidden");
          e.setInnerContent(`Reading ${login}`);
        },
      })
      .on("#u", put("value", login));
  if (b)
    w.on("title", {
      element(e) {
        e.setInnerContent(`${b.title} | Machcone`);
      },
    })
      .on('meta[property="og:title"]', put("content", b.title))
      .on('meta[property="og:description"],meta[name="description"]', put("content", b.facts));
  if (b && !project)
    w.on('meta[property="og:image"]', {
      element(e) {
        e.setAttribute("content", `${url.origin}/card/${b.login}.png`);
        e.after(
          `<meta property="og:image:width" content="${WIDTH}"><meta property="og:image:height" content="${HEIGHT}">`,
          { html: true },
        );
      },
    });
  const r = w.transform(page),
    h = new Headers(r.headers);
  h.set("cache-control", "no-cache");
  h.delete("etag");
  return new Response(r.body, { status: 200, headers: h });
}
const reply = ({ code, body }) =>
  new Response(body, {
    status: code,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });

export default {
  async fetch(req, env, ctx) {
    try {
      const url = new URL(req.url),
        ip = visitor(req.headers.get("cf-connecting-ip") || "none"),
        desk = env.DESK.getByName("desk");
      const seen = page => {
        const what = opened(req, page);
        if (what) ctx.waitUntil(desk.count(...apart(what, req, env.HOME_COUNTRY)).catch(() => {}));
      };
      if (url.pathname === "/") {
        seen("front");
        return await env.ASSETS.fetch(req);
      }
      const [, kind, name] = url.pathname.match(/^\/(u|card)\/([^/]+?)\/?$/) || [];
      if (kind && ["GET", "HEAD"].includes(req.method)) {
        const u = kind === "card" ? name.replace(/\.(svg|png)$/, "") : name;
        if (!validLogin(u)) return Response.redirect(url.origin + "/", 302);
        if (kind === "u") seen("map");
        else if (/\.png$/.test(name)) return await pictureReply(url, u, ip, env, ctx);
        return kind === "card" ? await cardReply(url, u, ip, env, ctx) : await pageReply(url, u, ip, env);
      }
      const [, look, carded] = url.pathname.match(/^\/(card|badge)\/([^/]+\/[^/]+)\.svg$/) || [];
      if (carded && ["GET", "HEAD"].includes(req.method))
        return validRepo(carded)
          ? await cardReply(url, carded, ip, env, ctx, look === "badge")
          : Response.redirect(url.origin + "/", 302);
      const [, repo] = url.pathname.match(/^\/r\/([^/]+\/[^/]+?)\/?$/) || [];
      if (repo && ["GET", "HEAD"].includes(req.method)) {
        if (!validRepo(repo)) return Response.redirect(url.origin + "/", 302);
        seen("project");
        return await pageReply(url, repo, ip, env);
      }
      // An address on GitHub with this site's name in place of github.com, or in front of it.
      const to = ["GET", "HEAD"].includes(req.method) && pathFrom(url.pathname);
      if (to) {
        if (opened(req, "")) ctx.waitUntil(desk.count("address").catch(() => {}));
        return Response.redirect(url.origin + to, 302);
      }
      if (!(await env.API_LIMITER.limit({ key: ip })).success)
        return reply(says(429, "Too many requests. Wait a minute."));
      if (url.pathname === "/api/days" && req.method === "GET")
        return reply({ code: 200, body: JSON.stringify(await desk.days()) });
      if (url.pathname === "/api/history" && req.method === "GET") {
        const r = url.searchParams.get("r") || "",
          table = url.searchParams.get("format") === "csv";
        if (!validRepo(r)) return reply(says(400, "That is not a GitHub project."));
        const is = await desk.history(r, table),
          a = reply(is);
        if (table && is.code === 200) {
          a.headers.set("content-type", "text/csv; charset=utf-8");
          a.headers.set(
            "content-disposition",
            `attachment; filename="machcone-${r.toLowerCase().replace("/", "-")}.csv"`,
          );
        }
        return a;
      }
      if (url.pathname === "/api/map" && req.method === "GET") {
        const r = url.searchParams.get("r"),
          u = r ?? url.searchParams.get("u") ?? "",
          after = +url.searchParams.get("after") || 0;
        if (r !== null && !validRepo(r)) return reply(says(400, "That is not a GitHub project."));
        return reply(
          r !== null || validLogin(u) ? await desk.look(u, after) : says(400, "That is not a GitHub username."),
        );
      }
      if (
        req.method === "POST" &&
        ["/api/map", "/api/renew", "/api/opt-out", "/api/left", "/api/feedback"].includes(url.pathname)
      ) {
        // Another site must not spend a visitor's requests.
        if (
          req.headers.get("origin") !== url.origin ||
          !(req.headers.get("content-type") || "").startsWith("application/json")
        )
          return reply(says(403, "Use the page to send this."));
        if (+(req.headers.get("content-length") || 1e9) > (url.pathname === "/api/feedback" ? 6000 : 500))
          return reply(says(413, "Too large."));
        const b = await req.json().catch(() => null);
        if (url.pathname === "/api/feedback") return reply(await feedback(b, ip, env));
        if (url.pathname === "/api/left") {
          if (!LEFT.includes(b?.to)) return reply(says(400, "Unknown site."));
          await desk.count(...apart(["to-" + b.to], req, env.HOME_COUNTRY));
          return new Response(null, { status: 204 });
        }
        if (url.pathname === "/api/map" && typeof b?.r === "string")
          return reply(validRepo(b.r) ? await desk.ask(b.r, ip) : says(400, "That is not a GitHub project."));
        if (typeof b?.u !== "string" || !validLogin(b.u)) return reply(says(400, "That is not a GitHub username."));
        if (url.pathname === "/api/map") return reply(await desk.ask(b.u, ip));
        if (url.pathname === "/api/renew") return reply(await desk.renew(b.u, ip));
        if (!Object.hasOwn(ORDER, b.action)) return reply(says(400, "Unknown action."));
        return reply(await desk.optOut(b.u, b.action, ip));
      }
      if (
        ["GET", "HEAD"].includes(req.method) &&
        !url.pathname.startsWith("/api/") &&
        (req.headers.get("accept") || "").includes("text/html")
      ) {
        const page = await env.ASSETS.fetch(new URL("/404", url));
        return new Response(page.body, { status: 404, headers: page.headers });
      }
      return reply(says(404, "Not found."));
    } catch (e) {
      console.error("request failed", e.message);
      return reply(says(500, "Something went wrong here. Try again in a minute."));
    }
  },
};
