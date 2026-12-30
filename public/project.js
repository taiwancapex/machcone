import { n, s, projectTitle, projectFacts, unitFor, change } from "./words.js";
import { el, titled, svg, showTip, ECO, readme, COUNTED } from "./app.js";
const $ = s => document.querySelector(s),
  month = t => new Date(t).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** The record of the project's packages. It is an extra: without it the page is complete. */
async function past(repo) {
  const box = $("#past"),
    q = `/api/history?r=${encodeURIComponent(repo)}`;
  box.hidden = true;
  box.dataset.repo = repo;
  let d;
  try {
    const r = await fetch(q);
    if (!r.ok) return;
    d = await r.json();
  } catch {
    return;
  }
  if (box.dataset.repo !== repo) return;
  const all = d.packages.slice(0, 8),
    days = all.flatMap(k => k.entries.map(e => Date.parse(e.day))),
    from = Math.min(...days),
    span = Math.max(1, Math.max(...days) - from);
  $("#pastlist").replaceChildren(
    ...all.map(k => {
      const most = Math.max(1, ...k.entries.map(e => e.total)),
        at = k.entries.map(e => [4 + ((Date.parse(e.day) - from) / span) * 252, 40 - (e.total / most) * 34]),
        [x, y] = at.at(-1);
      const words = change(k.entries),
        line = svg(
          "svg",
          { class: "trend", viewBox: "0 0 260 44", "aria-hidden": "true" },
          svg("path", { d: "M4 40H256", class: "base", fill: "none" }),
          svg("path", {
            d: "M" + at.map(p => p.map(v => v.toFixed(1)).join(" ")).join("L"),
            fill: "none",
            stroke: `var(--${k.system})`,
            "stroke-width": 2,
            "stroke-linejoin": "round",
          }),
          svg("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 3, fill: `var(--${k.system})` }),
        );
      return el(
        "li",
        {},
        el("div", {}, el("b", {}, k.name), el("small", {}, ECO[k.system])),
        line,
        el("div", {}, words),
      );
    }),
  );
  $("#pastnote").replaceChildren(
    d.packages.length > 8 ? `The ${d.packages.length} packages and every entry: ` : "Every entry: ",
    el("a", { href: q + "&format=csv", download: "" }, "CSV"),
    " or ",
    el("a", { href: q }, "JSON"),
    ". Counts are from ecosyste.ms, and like the downloads they are under ",
    el("a", { href: "https://creativecommons.org/licenses/by-sa/4.0/", rel: "noopener license" }, "CC BY-SA 4.0"),
    ". To cite them, name ecosyste.ms, Machcone, this page's address and the day of the entry. A package that stopped using this one stays in the count, so the line shows how many have ever used it. A jump can also mean that ecosyste.ms counts differently.",
  );
  box.hidden = false;
}

/** The page of a project: who had work merged there, latest first, and the packages that depend on it. */
export function project(d, again) {
  const name = d.repo.split("/")[1];
  document.title = `Who contributed to ${d.repo} | Machcone`;
  $("#project").hidden = false;
  $("#owner").src = d.avatar;
  $("#ptitle").textContent = projectTitle(d);
  $("#about").textContent = d.about || "";
  $("#about").hidden = !d.about;
  $("#pfacts").textContent = projectFacts(d);
  $("#source").href = "https://github.com/" + d.repo;
  $("#plink").onclick = async e => {
    const b = e.currentTarget,
      link = `${location.origin}/r/${d.repo}`;
    try {
      await navigator.clipboard.writeText(link);
      b.textContent = "Link copied";
    } catch {
      prompt("Copy this link", link);
    }
    setTimeout(() => (b.textContent = "Copy link"), 2000);
  };
  readme(
    "p",
    `${location.origin}/card/${d.repo}.svg`,
    `Who builds ${name.replace(/[[\]]/g, "")}`,
    `${location.origin}/r/${d.repo}`,
    `${location.origin}/badge/${d.repo}.svg`,
  );
  const at = Date.parse(d.at),
    old = Date.now() - at >= 864e5;
  $("#pagain").hidden = !old;
  $("#pagain").onclick = () => again(at);

  const from = Date.parse(d.people.map(p => p.days[0]).sort()[0] || d.at) - 864e5,
    x = t => Math.max(0, ((Date.parse(t) - from) / (at - from)) * 1000);
  // Whole years under a long time, single months under a short one.
  const marks = [],
    a = new Date(from),
    z = new Date(at),
    years = z.getUTCFullYear() - a.getUTCFullYear();
  if (years > 1)
    for (let y = a.getUTCFullYear() + 1, step = Math.ceil(years / 6); y <= z.getUTCFullYear(); y += step)
      marks.push([`${y}-01-01`, String(y)]);
  else {
    const months = years * 12 + z.getUTCMonth() - a.getUTCMonth(),
      step = Math.max(1, Math.ceil(months / 5));
    for (let m = 1; m <= months; m += step) {
      const t = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + m, 1)).toISOString().slice(0, 10);
      marks.push([t, month(t)]);
    }
  }
  $("#pyears").replaceChildren(
    ...marks.filter(m => x(m[0]) < 930).map(([t, text]) => svg("text", { x: x(t) / 10 + "%", y: 16 }, text)),
  );
  const row = p => {
    const t = svg(
      "svg",
      { class: "time", viewBox: "0 0 1000 60", preserveAspectRatio: "none", "aria-hidden": "true" },
      svg("path", { class: "base", "vector-effect": "non-scaling-stroke", d: "M0 30H1000" }),
      ...[...new Set(p.days)].map(q =>
        svg("path", { class: "tick", "vector-effect": "non-scaling-stroke", d: `M${x(q).toFixed(1)} 16V44` }),
      ),
    );
    t.onpointermove = e => {
      const b = t.getBoundingClientRect(),
        px = ((e.clientX - b.left) / b.width) * 1000,
        m = p.days.reduce((m, q) => (Math.abs(x(q) - px) < Math.abs(x(m) - px) ? q : m)),
        c = p.days.filter(q => q === m).length;
      showTip(Math.abs(x(m) - px) < 14 ? `${m}: ${s(c, "pull request")} merged` : "", e.clientX, e.clientY);
    };
    t.onpointerleave = () => showTip("");
    return el(
      "li",
      {},
      el(
        "a",
        { className: "face", href: "/u/" + p.login },
        el("img", { src: p.avatar, alt: "", width: 36, height: 36, loading: "lazy" }),
        el("span", {}, el("b", {}, p.login), el("small", {}, `${n(p.prs)} merged, last ${month(p.last)}`)),
      ),
      t,
      el("a", { className: "latest", href: p.url, rel: "noopener nofollow" }, ...titled(p.title)),
    );
  };
  const first = 40,
    more = $("#pmore");
  $("#people").replaceChildren(...d.people.slice(0, first).map(row));
  more.hidden = d.people.length <= first;
  $("#who").hidden = !d.people.length;
  more.textContent = `Show ${n(d.people.length - first)} more people`;
  more.onclick = () => {
    $("#people").append(...d.people.slice(first).map(row));
    more.hidden = true;
  };

  const unit = unitFor(Math.max(1, ...d.packages.map(p => p.total)), 300);
  $("#packs").hidden = !d.packages.length;
  $("#punit").textContent =
    `One dot is ${s(unit, "package")}. Packages that depend on several of these are counted at each, so the numbers must not be added up.`;
  const pack = k => {
    const dots = Math.round(k.total / unit),
      strip = svg("svg", { class: "dots", viewBox: "0 0 260 34", "aria-hidden": "true" });
    if (!dots) strip.append(svg("circle", { cx: 4, cy: 17, r: 1.8, fill: "none", stroke: `var(--${k.system})` }));
    else {
      let path = "";
      for (let i = 0; i < dots; i++) {
        const r = i % 7,
          o = (r % 2 ? -1 : 1) * Math.ceil(r / 2);
        path += `M${4 + Math.floor(i / 7) * 4.6} ${17 + o * 4.6}h.01`;
      }
      strip.append(
        svg("path", { d: path, stroke: `var(--${k.system})`, "stroke-width": 3.2, "stroke-linecap": "round" }),
      );
    }
    return el(
      "li",
      {},
      el("div", {}, el("b", {}, k.name), el("small", {}, ECO[k.system] + (d.source ? "" : `, version ${k.version}`))),
      strip,
      el(
        "div",
        { className: "count" },
        el("b", {}, n(k.total)),
        el("small", {}, d.source ? "directly" : `${n(k.direct)} directly`),
      ),
    );
  };
  const packs = $("#pmorepacks");
  $("#plist").replaceChildren(...d.packages.slice(0, 8).map(pack));
  packs.hidden = d.packages.length <= 8;
  packs.textContent = `Show ${d.packages.length - 8} more packages`;
  packs.onclick = () => {
    $("#plist").append(...d.packages.slice(8).map(pack));
    packs.hidden = true;
  };

  past(d.repo);

  $("#pnotes").replaceChildren(
    ...[
      "People are in the order of their latest merge, not of importance. Reviews, issues and commits pushed without a pull request do not show here.",
      d.read < d.merged
        ? `Only the latest ${n(d.read)} of ${n(d.merged)} merged pull requests were read, so earlier contributors can be missing.`
        : "",
      d.bots ? `${s(d.bots, "merge")} of bots ${d.bots === 1 ? "is" : "are"} left out.` : "",
      d.unnamed
        ? `${s(d.unnamed, "merge")} by accounts that no longer exist or are not shown here ${d.unnamed === 1 ? "is" : "are"} left out.`
        : "",
      ...(d.packages.length && d.source ? COUNTED : []),
      d.packages.length
        ? (d.source ? "" : "Package counts are lower bounds, as resolved by deps.dev. ") +
          "A package counts only if the project's own manifest names it and its registry page links back." +
          (d.packages.some(k => k.system === "MAVEN") ? " For Maven the group is what has to fit." : "")
        : `No npm, PyPI, Cargo or Maven package was found that ${name} publishes and that links back to it. Applications, documentation and Go modules have no count here, which does not make them small.`,
      d.cut ? "This project has so many packages that some were left out." : "",
      `Read on ${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} from GitHub and ${d.source || "deps.dev"}.`,
    ]
      .filter(Boolean)
      .map(t => el("li", {}, ...[t].flat())),
  );
}
