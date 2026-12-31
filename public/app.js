import { graph } from "./graph.js";
import { project } from "./project.js";
import { ANY, problemsFor } from "./problems.js";
import { n, s, top, down, measured, headline, facts, unitFor, targetFrom } from "./words.js";
const $ = s => document.querySelector(s),
  NS = "http://www.w3.org/2000/svg";
export const ECO = { NPM: "npm", PYPI: "PyPI", CARGO: "crates.io", MAVEN: "Maven" };
export const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
/** A title from GitHub: what stands between backticks becomes code, all of it as text. */
export const titled = text =>
  String(text ?? "")
    .split(/`([^`]+)`/)
    .map((t, i) => (i % 2 ? el("code", {}, t) : t));
export const svg = (tag, at, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const k in at) e.setAttribute(k, at[k]);
  e.append(...kids);
  return e;
};
/** So many dots in columns that grow from the middle line, or a hollow one for a package with less than a dot. */
export function dots(count, system, { x, y, rows, gap }) {
  const stroke = `var(--${system})`;
  if (!count) return svg("circle", { cx: x, cy: y, r: 1.8, fill: "none", stroke });
  let path = "";
  for (let i = 0; i < count; i++) {
    const row = i % rows,
      off = (row % 2 ? -1 : 1) * Math.ceil(row / 2);
    path += `M${x + Math.floor(i / rows) * gap} ${y + off * 4.6}h.01`;
  }
  return svg("path", { d: path, stroke, "stroke-width": 3.2, "stroke-linecap": "round" });
}
const tip = el("div", { id: "tip", hidden: true });
document.body.append(tip);
export function showTip(text, x, y) {
  tip.hidden = !text;
  if (!text) return;
  tip.textContent = text;
  tip.style.left = Math.max(4, Math.min(x + 14, innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = Math.max(4, y - tip.offsetHeight - 12) + "px";
}

const login = location.pathname.match(/^\/u\/([^/]+)\/?$/)?.[1] || new URLSearchParams(location.search).get("u"),
  repo = location.pathname.match(/^\/r\/([^/]+\/[^/]+?)\/?$/)?.[1];
const home = u => `${location.origin}/u/${encodeURIComponent(u)}`;
for (const f of document.querySelectorAll("header form,.ask")) {
  const box = f.querySelector("input");
  box.oninput = () => box.setCustomValidity("");
  f.onsubmit = e => {
    e.preventDefault();
    const to = targetFrom(box.value);
    if (to) location.href = to.includes("/") ? `/r/${to}` : home(to);
    else {
      box.setCustomValidity("Enter a GitHub username or owner/project, or paste an address from GitHub.");
      box.reportValidity();
    }
  };
}
$("#any").onclick = () => {
  const all = [...document.querySelectorAll(".tries a")];
  location.href = all[Math.floor(Math.random() * all.length)].href;
};
$("#u").value = login || repo || "";

const wait = ms => new Promise(r => setTimeout(r, ms)),
  get = async (q, o) => {
    const r = await fetch(q, o);
    return [r.status, await r.json()];
  };
/** Shows the map of an account or the page of a project, or asks for one and follows it through the queue. `after` asks for one that is newer than that; the one on the page stays there until it is done, or if it fails. */
async function load(u, after = 0) {
  const st = after && !u.includes("/") ? $("#news") : $("#status"),
    say = t => {
      if (st.textContent !== t) st.textContent = t;
    };
  $("#intro").hidden = true;
  st.hidden = false;
  if (!after) $("#map").hidden = $("#project").hidden = true;
  say(`Reading ${u}`);
  const key = u.includes("/") ? "r" : "u",
    q = `/api/map?${key}=${encodeURIComponent(u)}&after=${after}`;
  let misses = 0,
    asked = false;
  const stop = t => {
    say(t);
    $("#meanwhile").hidden = true;
    if (!after) {
      $("#ready").hidden = false;
      if (!$("#ready .tries")) $("#ready").append($(".tries").cloneNode(true));
      $("#ready button")?.remove();
    }
  };
  for (;;) {
    let code,
      d = null;
    try {
      [code, d] = await get(q);
      if (code === 404 && d.missing && !asked) {
        [code, d] = await get("/api/map", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ [key]: u }),
        });
        if (code !== 202 && code !== 200) return stop(d.error);
        asked = true;
        if (code === 200) continue;
      }
      misses = 0;
    } catch {
      code = 0;
      if (++misses > 5)
        return say("The connection was lost. Reload the page to go on; your place in the queue is kept.");
    }
    if (code === 200) {
      st.textContent = "";
      $("#status").hidden = $("#meanwhile").hidden = true;
      if (key === "r") project(d, at => load(u, at));
      else show(d);
      return;
    }
    if (code === 429) {
      await wait(15000);
      continue;
    } // many people behind one address
    if (code && code !== 202) return stop(d.error);
    if (code && !after) $("#meanwhile").hidden = false; // only once it is known that this takes a while
    if (code)
      say(
        d.counting
          ? "The hourly limit for counting packages is used up. This map goes on by itself; you can close the page and come back."
          : d.resting
            ? "GitHub's hourly limit is used up. This map goes on by itself; you can close the page and come back."
            : d.ahead
              ? `${s(d.ahead, "map")} ahead of this one. You can close the page and come back.`
              : `${d.say}. ${key === "r" ? "A new page takes up to a few minutes." : "A new map takes a few minutes."}`,
      );
    await wait(1000 * (d?.wait || 5));
  }
}

/** When the map was read, and one button: after a day it reads the account again, before that only if there is new merged work. */
function age(d) {
  const at = Date.parse(d.at),
    old = () => Date.now() - at >= 864e5,
    b = $("#again"),
    news = $("#news"),
    label = () => (b.textContent = old() ? "Read this account again" : "Check for new merged work");
  $("#read").textContent =
    `Read on ${new Date(at).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`;
  news.textContent = "";
  label();
  b.disabled = false;
  const newer = async () => {
    b.disabled = true;
    b.textContent = "Updating";
    await load(d.login, at);
    if (b.textContent === "Updating") {
      label();
      b.disabled = false;
    }
  }; // still so only if no newer map came
  if (d.old) return void newer(); // made before a change of what maps hold
  b.onclick = async () => {
    if (old()) return newer();
    b.disabled = true;
    b.textContent = "Checking";
    news.textContent = "";
    try {
      const [code, r] = await get("/api/renew", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ u: d.login }),
      });
      if (code === 202 || (code === 200 && !r.same)) return newer();
      news.textContent = r.same ? "No new merged work since then." : r.error;
    } catch {
      news.textContent = "The connection was lost. Try again.";
    }
    label();
    b.disabled = false;
  };
}

function show(d) {
  document.title = `Where ${d.login}'s code went | Machcone`;
  $("#map").hidden = false;
  $("#face").src = d.avatar;
  const given = d.projects.filter(p => !p.own),
    shown = measured(d);
  $("#title").textContent = headline(d);
  $("#facts").textContent = facts(d);
  const unit = unitFor(Math.max(1, ...shown.map(down))),
    used = [...new Set(shown.map(p => top(p).system))];
  $("#legend").replaceChildren(
    ...used.map(k => {
      const i = el("i");
      i.style.background = `var(--${k})`;
      return el("span", {}, i, ECO[k]);
    }),
    ...(used.length ? [`One dot is ${s(unit, "package")}`] : []),
  );
  rivers(d, shown, unit);
  const any = d.projects.length > 0;
  $("#graph").hidden = $(".bar").hidden = !any;
  $("#rivers").hidden = !shown.length;
  if (any) {
    const g = graph(d, unit);
    $("#save").onclick = () =>
      g
        .picture({
          title: $("#title").textContent,
          facts: $("#facts").textContent,
          foot: `${used.length ? `One dot is ${s(unit, "package")}. ` : ""}GitHub and ${d.source ? `${d.source} (CC BY-SA 4.0)` : "deps.dev"}, ${d.at.slice(0, 10)}`,
        })
        .toBlob(b => {
          const url = URL.createObjectURL(b);
          el("a", { href: url, download: `${d.login}-machcone.png` }).click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        });
    linkButton("#copy", home(d.login));
    postLinks("#post", home(d.login), `Where the merged pull requests of GitHub user ${d.login} go downstream, on Machcone.`);
  }
  readme("", `${location.origin}/card/${encodeURIComponent(d.login)}.svg`, "Where my code went", home(d.login));
  openings(d);
  $("#tries").replaceChildren(
    ...problemsFor(d).map(p => el("li", {}, el("span", {}, p.language || "Quick to try"), problem(p))),
  );
  $("#notes").replaceChildren(
    ...[
      ...(d.source
        ? COUNTED
        : [
            "Downstream means packages that depend on the project, directly or through other packages, as resolved by deps.dev.",
          ]),
      "The counts describe the project, not the size of one person's share in it.",
      d.source
        ? "Each count is for the project's most used package. Counts overlap between projects, so they are never added up."
        : "Counts are lower bounds. Each is the most depended-on version among recent release lines of the project's most used package. They overlap between projects, so they are never added up. The counted version can be older than some of the merged work shown.",
      "A package counts only if the project's own manifest names it and its registry page links back. For Maven the group is what has to fit. Applications, documentation and Go modules have no count here, which does not make them small.",
      d.cut ? "This account touches so many packages that some were left out." : "",
      d.read < d.merged ? `Only the latest ${n(d.read)} of ${n(d.merged)} merged pull requests were read.` : "",
      d.repos > given.length
        ? `${given.length} of ${n(d.repos)} projects were measured: those with the most merged work and those with the most stars.`
        : "",
      `Read on ${new Date(d.at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} from GitHub${d.places?.sites.length ? `, ${d.places.sites.map(p => p.site).join(", ")}` : ""} and ${d.source || "deps.dev"}.`,
    ]
      .filter(Boolean)
      .map(t => el("li", {}, ...[t].flat())),
  );
  places(d.places);
  jump(d);
  age(d);
  $("#mine").href = "/privacy?u=" + encodeURIComponent(d.login);
}

/** The licence of the counts, as a link. */
export const licence = () =>
  el("a", { href: "https://creativecommons.org/licenses/by-sa/4.0/", rel: "noopener license" }, "CC BY-SA 4.0");
/** What a count is and where it comes from. Maps and project pages show both; the second is also what the licence of the data asks for. */
export const COUNTED = [
  "Downstream means packages that name the project's package directly as a dependency, for development too, in any of their releases. Some may have dropped it since. Packages that need it only through others are not counted.",
  [
    "Package counts are from ",
    el("a", { href: "https://packages.ecosyste.ms/", rel: "noopener" }, "ecosyste.ms"),
    " under ",
    licence(),
    ". Machcone used deps.dev before. That site also followed dependencies through other packages, counted each version apart, and stopped on 14 December 2026 to do so for new versions. Numbers from before the change cannot be compared with these.",
  ],
];

/** The card for a README, behind its button. `p` is the prefix of the ids: nothing on a map, "p" on a project's page, which has a one-line badge too. */
export function readme(p, pic, alt, to, line) {
  const box = $(`#${p}readme`),
    add = $(`#${p}add`),
    code = src => `[![${alt}](${src})](${to})`;
  box.hidden = true;
  add.setAttribute("aria-expanded", "false");
  if (line) offer(`#${p}linecode`, `#${p}linetake`, code(line));
  offer(`#${p}code`, `#${p}take`, code(pic));
  add.onclick = () => {
    const open = box.hidden;
    box.hidden = !open;
    add.setAttribute("aria-expanded", open);
    if (open) {
      $(`#${p}sample`).src = pic;
      if (line) $(`#${p}line`).src = line;
    }
  };
}
/** A button that copies the address of a page. */
export function linkButton(button, link) {
  $(button).onclick = async e => {
    const b = e.currentTarget;
    try {
      await navigator.clipboard.writeText(link);
      b.textContent = "Link copied";
    } catch {
      prompt("Copy this link", link);
    }
    setTimeout(() => (b.textContent = "Copy link"), 2000);
  };
}
/** Links that open the composer of another site. Nothing is posted until the visitor posts it there. */
export function postLinks(where, link, text) {
  const to = (name, base, values) => el("a", { href: `${base}?${new URLSearchParams(values)}`, target: "_blank", rel: "noopener" }, name);
  $(where).replaceChildren(
    el("span", {}, "Post to"),
    to("X", "https://x.com/intent/post", { text, url: link }),
    to("LinkedIn", "https://www.linkedin.com/sharing/share-offsite/", { url: link }),
    to("Bluesky", "https://bsky.app/intent/compose", { text: `${text} ${link}` }),
    to("Threads", "https://www.threads.net/intent/post", { text: `${text} ${link}` }),
  );
}
/** Markdown to copy, and its button. */
function offer(where, button, code) {
  $(where).textContent = code;
  $(button).onclick = async e => {
    const b = e.currentTarget;
    try {
      await navigator.clipboard.writeText(code);
      b.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren($(where));
      b.textContent = "Selected: copy it now";
    }
    setTimeout(() => (b.textContent = "Copy Markdown"), 2500);
  };
}
/** A list that starts short, with a button for the rest. */
function fill(list, more, rows, first = 5) {
  $(list).replaceChildren(...rows.slice(0, first));
  const b = $(more),
    rest = rows.length - first;
  b.hidden = rest <= 0;
  b.textContent = `Show ${rest} more`;
  b.onclick = () => {
    $(list).append(...rows.slice(first));
    b.hidden = true;
    rows[first].querySelector("a")?.focus();
  };
}
/** Links to the parts of a map, with what is in them. */
function jump(d) {
  const w = d.waiting,
    wait = w ? w.yours.length + w.reviews.length + w.answers.length : 0,
    open = d.openings.length + (d.wanted?.openings.length || 0),
    sites = d.places?.sites || [];
  const to = (id, count, text, more) =>
    count ? [el("a", { href: "#" + id }, el("b", {}, n(count) + (more ? "+" : "")), " " + text)] : []; // "+": each of the three lists holds 8 at most (MOST in src/now.js)
  $("#jump").replaceChildren(
    ...to(
      "waiting",
      wait,
      wait === 1 ? "thing waiting" : "things waiting",
      w && [w.yours, w.reviews, w.answers].some(l => l.length === 8),
    ),
    ...to("pick", open, open === 1 ? "open issue to take" : "open issues to take"),
    ...(sites.length ? [el("a", { href: "#places" }, "On " + sites.map(p => p.site).join(", "))] : []),
  );
  $("#jump").hidden = !$("#jump").children.length;
}
function places(p) {
  $("#places").hidden = !p || (!p.sites.length && !p.links.length);
  if (!p) return;
  $("#sites").replaceChildren(
    ...p.sites.map(x =>
      el(
        "li",
        {},
        el("span", {}, x.site),
        el(
          "div",
          {},
          el("a", { href: x.url, rel: "noopener nofollow" }, x.name),
          el(
            "small",
            {},
            `${x.facts.map(([c, w]) => s(c, w)).join(", ")}. ${x.by === "github" ? "Same GitHub account, by its sign-in." : "Linked on the GitHub profile."}`,
          ),
          ...x.items.map(i =>
            el(
              "small",
              { className: "tops" },
              el("a", { href: i.url, rel: "noopener nofollow" }, i.name),
              i.unit ? `, ${n(i.count)} ${i.unit}` : `, ${i.repo}`,
            ),
          ),
        ),
      ),
    ),
  );
  $("#links").hidden = !p.links.length;
  $("#links").replaceChildren(...p.links.map(l => el("a", { href: l.url, rel: "noopener nofollow" }, l.name)));
  const has = new Set(p.sites.map(x => x.site)),
    can = ["npm", "Hugging Face", "GitLab"].filter(x => !has.has(x));
  $("#how").textContent = can.length
    ? `Is this your account? Link your ${can.length > 1 ? can.slice(0, -1).join(", ") + " or " + can.at(-1) : can[0]} page on your GitHub profile, and the next map shows it here.`
    : "";
}

function rivers(d, shown, unit) {
  $("#rows").replaceChildren();
  $("#years").replaceChildren();
  $("#more").hidden = true;
  const from = Date.parse(shown.map(p => p.first).sort()[0] || "2020-01-01"),
    to = Date.parse(d.at),
    x = t => ((Date.parse(t) - from) / (to - from)) * 1000;
  const y0 = new Date(from).getUTCFullYear() + 1,
    y1 = new Date(to).getUTCFullYear(),
    step = Math.max(1, Math.ceil((y1 - y0) / 6));
  for (let y = y0; y <= y1; y += step)
    $("#years").append(svg("text", { x: x(`${y}-01-01`) / 10 + "%", y: 16 }, String(y)));
  const row = p => {
    const t = svg("svg", { class: "time", viewBox: "0 0 1000 60", preserveAspectRatio: "none", "aria-hidden": "true" });
    // The stream widens with every merged pull request: its half-width is the square root of how many there are so far.
    const w = c => Math.min(13, 1 + Math.sqrt(c) * 1.3),
      up = [],
      lo = [];
    let c = p.own ? 4 : 0,
      at = x(p.first);
    up.push([at, 30 - w(c)]);
    lo.push([at, 30 + w(c)]);
    for (const m of p.merges) {
      at = x(m.at);
      up.push([at, 30 - w(c)]);
      lo.push([at, 30 + w(c)]);
      c++;
      up.push([at, 30 - w(c)]);
      lo.push([at, 30 + w(c)]);
    }
    up.push([1000, 30 - w(c)]);
    lo.push([1000, 30 + w(c)]);
    t.append(
      svg("path", {
        class: "flow",
        d: "M" + [...up, ...lo.reverse()].map(q => q.map(v => v.toFixed(1)).join()).join("L") + "Z",
      }),
    );
    for (const m of p.merges)
      t.append(
        svg("path", { class: "tick", "vector-effect": "non-scaling-stroke", d: `M${x(m.at).toFixed(1)} 14V46` }),
      );
    t.onpointermove = e => {
      const b = t.getBoundingClientRect(),
        px = ((e.clientX - b.left) / b.width) * 1000;
      let m = null;
      for (const q of p.merges) if (Math.abs(x(q.at) - px) < Math.abs((m ? x(m.at) : 1e9) - px)) m = q;
      showTip(
        m && Math.abs(x(m.at) - px) < 14
          ? `${m.at}: ${m.title}${m.add === undefined ? "" : ` (+${n(m.add)} −${n(m.del)})`}`
          : p.own
            ? `Owned since ${p.first}`
            : "",
        e.clientX,
        e.clientY,
      );
    };
    t.onpointerleave = () => showTip("");
    const k = top(p),
      share = k.total / unit,
      delta = svg("svg", { class: "delta", viewBox: "0 0 250 60", "aria-hidden": "true" });
    const H = w(c);
    delta.append(svg("path", { class: "flow", d: `M-2 ${30 - H}L10 ${30 - H}L10 ${30 + H}L-2 ${30 + H}Z` }));
    delta.append(dots(share < 1 ? 0 : Math.round(share), k.system, { x: 14.6, y: 30, rows: 11, gap: 4.2 }));
    return el(
      "li",
      {},
      el(
        "div",
        { className: "repo" },
        el("a", { href: "https://github.com/" + p.repo }, p.repo),
        el("small", {}, p.own ? "Own project" : `${p.prs} merged, last ${p.last.slice(0, 4)}`),
        el("a", { className: "all", href: "/r/" + p.repo }, "All contributors"),
      ),
      t,
      delta,
      el("div", { className: "count" }, el("b", {}, n(k.total)), el("small", {}, k.name)),
    );
  };
  const first = 12,
    more = $("#more");
  $("#rows").append(...shown.slice(0, first).map(row));
  if (shown.length > first) {
    more.hidden = false;
    more.textContent = `Show ${shown.length - first} more projects`;
    more.onclick = () => {
      $("#rows").append(...shown.slice(first).map(row));
      more.hidden = true;
    };
  }
}

/** A problem at Nullcline. It opens beside the map, and only this site's name goes along, never whose map it was. */
const problem = p =>
  el(
    "div",
    {},
    el("a", { href: p.url, target: "_blank", rel: "noopener", referrerPolicy: "origin" }, p.title),
    el("small", {}, p.text),
  );
export const why = o =>
  [
    o.kind === "asked" ? "The project asks for help with this" : "Reported bug",
    o.reactions ? s(o.reactions, "reaction") : "",
    `${s(o.yours, "pull request")} merged here before, last in ${o.last.slice(0, 4)}`,
    `open since ${o.created.slice(0, 4)}`,
  ]
    .filter(Boolean)
    .join(", ");
const WHY = {
  changes: "Changes were requested",
  conflict: "Conflicts with the base branch",
  checks: "A check failed",
  approved: "Approved, not merged yet",
};
function openings(d) {
  const w = d.waiting,
    day = t =>
      new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
    item = (o, text) =>
      el(
        "li",
        {},
        el("span", {}, o.repo),
        el("div", {}, el("a", { href: o.url, rel: "noopener nofollow" }, ...titled(o.title)), el("small", {}, text)),
      );
  const turn = w
    ? [
        ...w.yours.map(o =>
          item(
            o,
            `Own pull request. ${o.why.map((k, i) => (i ? WHY[k][0].toLowerCase() + WHY[k].slice(1) : WHY[k])).join(", ")}. Last active ${day(o.updated)}`,
          ),
        ),
        ...w.reviews.map(o => item(o, `A review was asked for. Last active ${day(o.updated)}`)),
        ...w.answers.map(o => item(o, `Pull request to an own project, no review yet. Opened ${day(o.created)}`)),
      ]
    : [];
  $("#waiting").hidden = !turn.length;
  fill("#turn", "#moreturn", turn, 6);
  $("#known").hidden = !d.merged;
  $("#wanted").hidden = !d.wanted;
  $("#pick").hidden = !d.merged && !d.wanted;
  $("#next").hidden = $("#pick").hidden && !turn.length;
  fill(
    "#open",
    "#moreopen",
    d.openings.length
      ? d.openings.map(o =>
          el(
            "li",
            {},
            el("span", {}, o.repo),
            el(
              "div",
              {},
              el("a", { href: o.url, rel: "noopener nofollow" }, ...titled(o.title)),
              el("small", {}, why(o)),
            ),
          ),
        )
      : [el("li", {}, "No open issue in these projects matches right now.")],
  );
  if (d.wanted) wanted(d.wanted);
}
function wanted(w) {
  $("#from").textContent = !w.packages
    ? "No package.json, pyproject.toml, requirements.txt, Cargo.toml, pom.xml or Gradle file in the top folder of its public repositories names a package, so there is nothing to look up."
    : `${w.named > w.packages ? `${n(w.packages)} of ` : ""}${s(w.named, "package")} named in the top folder of ${s(w.repos, "public repository", "public repositories")} ${w.named === 1 ? "was" : "were"} checked for issues that ask for help.${w.lost ? ` For ${n(w.lost)} of them the registry names no GitHub repository.` : ""}`;
  const about = o =>
    [
      o.first ? "Marked as a good first issue" : "The project asks for help with this",
      `${o.package} is used by ${o.by.map(r => r.split("/")[1]).join(", ")}`,
      `last active ${new Date(o.updated).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}`,
    ].join(", ");
  fill(
    "#asks",
    "#moreasks",
    w.openings.map(o =>
      el(
        "li",
        {},
        el("span", {}, o.repo),
        el(
          "div",
          {},
          el("a", { href: o.url, rel: "noopener nofollow" }, ...titled(o.title)),
          el("small", {}, about(o)),
        ),
      ),
    ),
  );
  $("#quiet").hidden = !w.quiet.length;
  $("#quiet").replaceChildren(
    "No free call for help from the last two years was found in ",
    ...w.quiet.flatMap((r, i) => [
      i ? ", " : "",
      el("a", { href: `https://github.com/${r}/issues`, rel: "noopener nofollow" }, r),
    ]),
    ".",
  );
}

$("#meanwhile").append(problem(ANY));
// Last, because load() uses everything above.
if (login || repo) {
  document.head.append(el("meta", { name: "robots", content: "noindex" }));
  load(login || repo);
}
