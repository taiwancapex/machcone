// Everything that the Worker asks other sites: GitHub, ecosyste.ms, deps.dev and the sites that an account links to.
import { AGENT as COUNTS_AGENT, BATCH, idOf, packagesIn, purlOf } from "./counts.js";
import { HOUR, MIN, RULES, Busy, Later, Pause, TooLarge, Wait, hash, readJson, wait } from "./rules.js";

/** `desk` keeps the answers and the hourly limits. */
export class Net {
  constructor(desk, env) {
    this.desk = desk;
    this.env = env;
  }

  /** The network as collect() sees it: every answer is stored, so the next alarm goes on where this one stopped. */
  for(login, mine, calls, room) {
    let left = room;
    const flying = new Map();
    const self = {
      stopped: false,
      open: [],
      saved: 0,
      calls,
      cut: false,
      allow: id => !this.desk.one("SELECT 1 FROM owners WHERE id=? AND blocked=1", id),
    };
    const once = (key, work) => {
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
    const kept = key => this.desk.one("SELECT value FROM memo WHERE login=? AND key=?", login, key);
    const keep = (key, text) => {
      if (!mine()) return;
      this.desk.sql.exec("INSERT OR REPLACE INTO memo VALUES(?,?,?)", login, key, text);
      self.saved++;
    };
    // Answers about packages are kept for everybody.
    const shared = key => this.desk.one("SELECT value FROM deps WHERE url=? AND at>?", key, Date.now() - RULES.deps);
    const share = (key, value) =>
      this.desk.sql.exec("INSERT OR REPLACE INTO deps VALUES(?,?,?)", key, Date.now(), JSON.stringify(value));
    // With `lighter`, a question that GitHub gives up on is asked once more in the shorter form that lighter() makes of it.
    self.gql = async (query, variables = {}, pick = d => d, optional = false, lighter = null) => {
      const key = await hash(query + JSON.stringify(variables));
      const old = kept(key);
      if (old) return JSON.parse(old.value);
      if (optional && over()) return null;
      return once(key, async () => {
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
        keep(key, v);
        return JSON.parse(v);
      });
    };
    // Other sites, for one account only: kept with this map's answers, so that nothing stays once the map is done. Whatever goes wrong there, the map does without.
    self.site = async (url, pick) => {
      const old = kept(url);
      if (old) return JSON.parse(old.value);
      if (over()) return null;
      return once(url, async () => {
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
        keep(url, JSON.stringify(v));
        return v;
      });
    };
    self.json = async (url, pick) => {
      const old = shared(url);
      if (old) return JSON.parse(old.value);
      if (over()) return null;
      return once(url, async () => {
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
        share(url, v);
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
          const old = shared(key(k));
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
          share(key(k), c);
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
      rest = +(this.desk.meta("counts-rest") || 0);
    if (rest > now) throw new Wait(rest);
    const [h, used] = (this.desk.meta("counts") || "0 0").split(" ").map(Number),
      c = h === hour ? used : 0;
    if (c >= most) throw new Wait((hour + 1) * HOUR);
    this.desk.meta("counts", `${hour} ${c + 1}`);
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
      this.desk.meta("counts-rest", until);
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
    if (remaining !== null && +remaining < 100 && reset > Date.now()) this.desk.restUntil(reset); // leave room for opt-outs
    return j.data;
  }
}
