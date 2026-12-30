import { el, titled, showTip, ECO, why } from "./app.js";
import { label, usedBy } from "./words.js";
/** The logo's three shapes, as in brand/logo.svg, with their colours on a dark ground. */
const LOGO = [
  ["M 17.809 75.191 A 41.000 41.000 0 0 1 75.791 17.209 Z", "#E4EEF0"],
  [
    "M 81.238 23.962 A 40.500 40.500 0 0 1 23.962 81.238 L 30.114 75.086 A 31.800 31.800 0 0 0 75.086 30.114 Z",
    "#E4EEF0",
  ],
  [
    "M 71.550 33.650 A 26.800 26.800 0 0 1 33.650 71.550 L 39.801 65.399 A 18.100 18.100 0 0 0 65.399 39.801 Z",
    "#5B8DEF",
  ],
];
/** Force-directed view: account, projects, their most used package with its downstream dots, and open issues. */
export function graph(d, unit) {
  const box = document.querySelector("#graph"),
    cv = box.querySelector("canvas"),
    card = document.querySelector("#card");
  const nodes = [],
    links = [],
    add = (o, to, len) => {
      nodes.push(o);
      if (to) links.push({ a: to, b: o, len });
      return o;
    };
  const me = add({ kind: "me", r: 20, name: d.login });
  const list = d.projects;
  list.forEach((p, i) => {
    const a = i * 2.39996,
      k = p.packages[0],
      dots = k ? k.total / unit : 0,
      field = dots >= 1 ? 3 * Math.sqrt(dots) + 5 : 4;
    const r = add(
      {
        kind: "repo",
        p,
        r: p.own ? 8 : 4 + Math.min(9, Math.sqrt(p.prs) * 1.6),
        name: p.repo.split("/")[1],
        x: Math.cos(a) * 200,
        y: Math.sin(a) * 200,
      },
      me,
      k ? 150 + field * 0.7 : 110,
    );
    if (k)
      add(
        { kind: "pack", k, dots, r: field, name: label(k), p, x: Math.cos(a) * 330, y: Math.sin(a) * 330 },
        r,
        field + 26,
      );
    for (const o of d.openings.filter(o => o.repo === p.repo))
      add(
        { kind: "open", o, r: 5, name: "#" + o.number, x: Math.cos(a) * 240, y: Math.sin(a) * 240 + (o.number % 7) },
        r,
        26,
      );
  });
  me.x = me.y = 0;
  for (const m of nodes) {
    m.vx = m.vy = 0;
  }
  const near = new Map(nodes.map(m => [m, new Set([m])]));
  for (const l of links) {
    near.get(l.a).add(l.b);
    near.get(l.b).add(l.a);
  }
  const wide = box.clientWidth > box.clientHeight * 1.3 ? 0.8 : 0; // use the width of a landscape screen
  let g = cv.getContext("2d"),
    D = devicePixelRatio || 1,
    heat = 1,
    view = { x: 0, y: 0, k: 1 },
    hot = null,
    picked = null,
    grab = null,
    moved = false,
    touched = false,
    W,
    H,
    css,
    asked = false;
  const step = () => {
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i],
          b = nodes[j];
        let x = b.x - a.x,
          y = b.y - a.y;
        const q = x * x + y * y || 1,
          r = Math.sqrt(q),
          min = a.r + b.r + 12;
        const f = (r < min ? (min - r) * 0.5 : 0) + Math.min(6, 900 / q) * heat;
        x *= f / r;
        y *= f / r;
        a.vx -= x;
        a.vy -= y;
        b.vx += x;
        b.vy += y;
      }
    for (const l of links) {
      const x = l.b.x - l.a.x,
        y = l.b.y - l.a.y,
        r = Math.hypot(x, y) || 1,
        f = (r - (l.a === me ? l.len * (1 + wide * (x / r) ** 2) : l.len)) * 0.06 * heat;
      l.a.vx += (x / r) * f;
      l.a.vy += (y / r) * f;
      l.b.vx -= (x / r) * f;
      l.b.vy -= (y / r) * f;
    }
    for (const m of nodes) {
      m.vx -= m.x * 0.002 * heat;
      m.vy -= m.y * 0.002 * heat;
      if (m !== grab && m !== me) {
        m.x += m.vx;
        m.y += m.vy;
      }
      m.vx *= 0.55;
      m.vy *= 0.55;
    }
    heat *= 0.985;
  };
  const fit = () => {
    let x0 = 1e9,
      x1 = -1e9,
      y0 = 1e9,
      y1 = -1e9;
    for (const m of nodes) {
      x0 = Math.min(x0, m.x - m.r);
      x1 = Math.max(x1, m.x + m.r);
      y0 = Math.min(y0, m.y - m.r);
      y1 = Math.max(y1, m.y + m.r + 14);
    }
    view.k = Math.min(W / (x1 - x0 + 50), H / (y1 - y0 + 60), 1.6);
    view.x = (-(x0 + x1) / 2) * view.k;
    view.y = (-(y0 + y1) / 2) * view.k;
  };
  const colours = () => {
    const c = getComputedStyle(document.documentElement);
    css = Object.fromEntries(
      ["water", "land", "ink", "soft", "line", "stream", "NPM", "PYPI", "CARGO", "MAVEN"].map(k => [
        k,
        c.getPropertyValue("--" + k).trim(),
      ]),
    );
  };
  const draw = (shift = 0) => {
    g.setTransform(D, 0, 0, D, shift * D, 0);
    g.clearRect(0, 0, W, H);
    g.translate(W / 2 + view.x, H / 2 + view.y);
    g.scale(view.k, view.k);
    const focus = hot || picked,
      lit = m => !focus || near.get(focus).has(m) || (focus.p && focus.p === m.p),
      fade = m => (g.globalAlpha = lit(m) ? 1 : 0.15);
    for (const l of links) {
      g.globalAlpha = lit(l.a) && lit(l.b) ? 0.7 : 0.1;
      g.strokeStyle = l.b.kind === "open" ? css.ink : css.stream;
      g.setLineDash(l.b.kind === "open" ? [3, 3] : []);
      g.lineWidth = l.b.kind === "repo" && !l.b.p.own ? Math.min(6, 1 + Math.sqrt(l.b.p.prs) * 0.6) : 1.2;
      g.beginPath();
      g.moveTo(l.a.x, l.a.y);
      g.lineTo(l.b.x, l.b.y);
      g.stroke();
    }
    g.setLineDash([]);
    for (const m of nodes) {
      fade(m);
      g.beginPath();
      if (m.kind === "pack") {
        g.fillStyle = css.land;
        g.arc(m.x, m.y, m.r, 0, 7);
        g.fill();
        g.fillStyle = g.strokeStyle = css[m.k.system];
        const N = Math.round(m.dots);
        if (m.dots < 1) {
          g.lineWidth = 1.5;
          g.beginPath();
          g.arc(m.x, m.y, 2.5, 0, 7);
          g.stroke();
        } else
          for (let i = 0; i < N; i++) {
            const r = 3 * Math.sqrt(i + 0.5),
              a = i * 2.39996;
            g.beginPath();
            g.arc(m.x + r * Math.cos(a), m.y + r * Math.sin(a), 1.7, 0, 7);
            g.fill();
          }
      } else if (m.kind === "open") {
        g.fillStyle = css.land;
        g.strokeStyle = css.ink;
        g.lineWidth = 2;
        g.moveTo(m.x, m.y - 6);
        g.lineTo(m.x + 6, m.y);
        g.lineTo(m.x, m.y + 6);
        g.lineTo(m.x - 6, m.y);
        g.closePath();
        g.fill();
        g.stroke();
      } else {
        g.arc(m.x, m.y, m.r, 0, 7);
        g.fillStyle = m.kind === "me" ? css.ink : m.p.own ? css.land : css.stream;
        g.fill();
        g.strokeStyle = m.p?.own ? css.stream : css.land;
        g.lineWidth = 2;
        g.stroke();
      }
    }
    // Labels keep their size on screen and stay clear of each other and of every circle: below, right, left or above their
    // own, in that order, since a name above a circle can be taken for that of the one over it. One without room is left out until you zoom in.
    const put = [],
      size = 13 / view.k,
      px = 1 / view.k,
      high = size * 1.15;
    g.font = `${size}px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "top";
    g.lineJoin = "round";
    const rank = m =>
      m === focus
        ? 1e9
        : m === me
          ? 1e8
          : m.kind === "pack"
            ? m.k.total
            : m.kind === "repo"
              ? m.p.packages[0]?.total / 2 || m.p.prs
              : 0;
    const left = (-W / 2 - view.x) * px,
      right = (W / 2 - view.x) * px,
      reach = m => (m.kind === "open" ? 6 : m.kind === "pack" && m.dots < 1 ? 3 : m.r);
    const top = (-H / 2 - view.y + 6) * px,
      free = (m, x, y, w) =>
        x > left &&
        x + w < right &&
        (y > top || m.y < top) &&
        !put.some(o => x < o[0] + o[2] + 5 * px && o[0] < x + w + 5 * px && y < o[1] + high && o[1] < y + high) &&
        !nodes.some(
          o =>
            o !== m &&
            Math.hypot(o.x - Math.max(x, Math.min(o.x, x + w)), o.y - Math.max(y, Math.min(o.y, y + high))) <
              reach(o) + px,
        );
    for (const m of [...nodes].sort((a, b) => rank(b) - rank(a))) {
      if (m.kind === "open" && m !== focus) continue;
      const w = g.measureText(m.name).width,
        gap = reach(m) + 4 * px,
        seen = m.x > left && m.x < right,
        under = seen ? Math.max(left + 6 * px, Math.min(right - 6 * px - w, m.x - w / 2)) : m.x - w / 2;
      const at = [
          [under, m.y + gap],
          [m.x + gap, m.y - high / 2],
          [m.x - gap - w, m.y - high / 2],
          [under, m.y - gap - high],
        ],
        [x, y] = at.find(p => free(m, ...p, w)) || (m === focus || m === me ? at[0] : []);
      if (x === undefined) continue;
      put.push([x, y, w]);
      fade(m);
      g.strokeStyle = css.land;
      g.lineWidth = 4 * px;
      g.strokeText(m.name, x + w / 2, y);
      g.fillStyle = m.kind === "pack" ? css.soft : css.ink;
      g.fillText(m.name, x + w / 2, y);
    }
    g.globalAlpha = 1;
  };
  const frame = () => {
    asked = false;
    if (heat > 0.02) {
      step();
      if (!touched) fit();
    }
    draw();
    if (heat > 0.02) ask();
  };
  const ask = () => {
    if (!asked) {
      asked = true;
      requestAnimationFrame(frame);
    }
  };
  const size = () => {
    const b = cv.getBoundingClientRect();
    D = devicePixelRatio || 1;
    if (!b.width) return;
    W = b.width;
    H = b.height;
    cv.width = W * D;
    cv.height = H * D;
    if (!touched) fit();
    ask();
  };
  const world = e => {
    const b = cv.getBoundingClientRect();
    return [(e.clientX - b.left - W / 2 - view.x) / view.k, (e.clientY - b.top - H / 2 - view.y) / view.k];
  };
  const hit = e => {
    const [x, y] = world(e);
    let best = null,
      bd = 1e9;
    for (const m of nodes) {
      const q = Math.hypot(m.x - x, m.y - y) - m.r;
      if (q < 8 / view.k && q < bd) {
        bd = q;
        best = m;
      }
    }
    return best;
  };
  const say = m =>
    m.kind === "me"
      ? m.name
      : m.kind === "repo"
        ? `${m.p.repo}: ${m.p.own ? "own project" : m.p.prs + " merged"}`
        : m.kind === "pack"
          ? `${m.k.name}: ${d.source ? "" : "at least "}${m.k.total.toLocaleString("en-US")} dependent packages`
          : m.o.title;
  const zoom = (f, cx = 0, cy = 0) => {
    touched = true;
    const k = Math.max(0.15, Math.min(6, view.k * f)),
      q = k / view.k;
    view.x = cx - (cx - view.x) * q;
    view.y = cy - (cy - view.y) * q;
    view.k = k;
    ask();
  };
  const open = m => {
    picked = m && m !== me ? m : null;
    card.hidden = !picked;
    if (!picked) return ask();
    const p = picked.p || d.projects.find(p => p.repo === picked.o.repo),
      k = p.packages[0],
      iss = d.openings.filter(o => o.repo === p.repo);
    card.replaceChildren(
      el("a", { href: "https://github.com/" + p.repo }, el("b", {}, p.repo)),
      el("p", {}, p.own ? "Own project" : `${p.prs} merged, ${p.first.slice(0, 4)} to ${p.last.slice(0, 4)}`),
      el("p", {}, el("a", { href: "/r/" + p.repo }, "All contributors")),
      el(
        "p",
        {},
        k
          ? d.source
            ? `${usedBy(k.total, `${k.name} (${ECO[k.system]})`, d.source)}.`
            : `At least ${k.total.toLocaleString("en-US")} packages depend on ${k.name} ${k.version} (${ECO[k.system]}), ${k.direct.toLocaleString("en-US")} of them directly.`
          : "No package found that can be counted.",
      ),
      ...(p.merges.length
        ? [
            el(
              "ul",
              {},
              ...p.merges
                .slice(-4)
                .reverse()
                .map(m => el("li", {}, el("a", { href: m.url }, ...titled(m.title)))),
            ),
          ]
        : []),
      ...iss.flatMap(o => [
        el("p", {}, el("a", { href: o.url, rel: "noopener nofollow" }, ...titled(o.title))),
        el("p", {}, why(o)),
      ]),
    );
    ask();
  };
  let from = null;
  const fingers = new Map();
  cv.onpointerdown = e => {
    cv.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    grab = fingers.size === 1 ? hit(e) : null;
    from = [e.clientX, e.clientY];
    moved = fingers.size > 1;
  };
  cv.onpointermove = e => {
    if (!fingers.size) {
      const h = hit(e);
      if (h !== hot) {
        hot = h;
        ask();
      }
      cv.style.cursor = h ? "pointer" : "grab";
      return showTip(h ? say(h) : "", e.clientX, e.clientY);
    }
    if (!fingers.has(e.pointerId)) return;
    if (fingers.size === 2) {
      const gap = () => {
          const [a, b] = [...fingers.values()];
          return Math.hypot(a[0] - b[0], a[1] - b[1]);
        },
        was = gap();
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      return zoom(gap() / was);
    }
    const old = fingers.get(e.pointerId);
    if (!moved && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 4) return;
    moved = touched = true;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (grab && grab !== me) {
      [grab.x, grab.y] = world(e);
      heat = Math.max(heat, 0.3);
    } else {
      view.x += e.clientX - old[0];
      view.y += e.clientY - old[1];
    }
    ask();
  };
  cv.onpointerup = e => {
    fingers.delete(e.pointerId);
    if (!moved) open(hit(e));
    grab = null;
  };
  cv.onpointercancel = e => {
    fingers.delete(e.pointerId);
    grab = null;
  };
  cv.onpointerleave = () => {
    hot = null;
    showTip("");
    ask();
  };
  cv.onkeydown = e => {
    const m = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (m) {
      e.preventDefault();
      touched = true;
      view.x += m[0];
      view.y += m[1];
      ask();
    } else if (e.key === "+") zoom(1.3);
    else if (e.key === "-") zoom(0.77);
    else if (e.key === "Escape") open(null);
  };
  for (const b of box.querySelectorAll("[data-z]"))
    b.onclick = () => {
      if (+b.dataset.z) zoom(+b.dataset.z);
      else {
        touched = false;
        fit();
        ask();
      }
    };
  cv.onwheel = e => {
    e.preventDefault();
    const b = cv.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - b.left - W / 2, e.clientY - b.top - H / 2);
  };
  card.hidden = true;
  colours();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    colours();
    ask();
  });
  for (let i = 0; i < 120; i++) step();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    while (heat > 0.02) step();
  }
  if (box.watch) box.watch.disconnect();
  (box.watch = new ResizeObserver(size)).observe(cv);
  size();
  /** The map as a 1200 x 630 picture for a post, always in the dark colours, whatever is zoomed or selected. */
  const picture = ({ title, facts, foot }) => {
    const out = el("canvas", { width: 2400, height: 1260 }),
      was = { g, D, W, H, view, hot, picked, css },
      font = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Segoe UI", sans-serif';
    g = out.getContext("2d");
    D = 2;
    W = 730;
    H = 630;
    view = {};
    hot = picked = null;
    css = {
      water: "#10242F",
      land: "#10242F",
      ink: "#E4EEF0",
      soft: "#A0B7BF",
      line: "#31505E",
      stream: "#5FB4C4",
      NPM: "#3F8FE0",
      PYPI: "#C9921A",
      CARGO: "#D44A86",
      MAVEN: "#648232",
    };
    fit();
    draw(470);
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.globalCompositeOperation = "destination-over";
    g.fillStyle = css.water;
    g.fillRect(0, 0, 1200, 630);
    g.globalCompositeOperation = "source-over";
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    const write = (text, y, size, weight, colour, most, x = 48) => {
      g.font = `${weight} ${size}px ${font}`;
      g.fillStyle = colour;
      const lines = [""];
      for (const w of text.split(" ")) {
        const t = (lines.at(-1) + " " + w).trim();
        if (g.measureText(t).width > 410 && lines.at(-1)) lines.push(w);
        else lines[lines.length - 1] = t;
      }
      if (lines.length > most) return null;
      for (const l of lines) {
        g.fillText(l, x, y, 410);
        y += size * 1.14;
      }
      return y;
    };
    let y = null;
    for (const size of [46, 40, 34, 28, 22])
      if ((y = write(title, 48 + size * 0.8, size, 600, css.ink, Math.floor(330 / (size * 1.14)))) !== null) break;
    write(facts, (y ?? 400) + 22, 19, 400, css.soft, 7);
    write(foot, 580, 15, 400, css.soft, 2);
    g.save();
    g.translate(44, 500);
    g.scale(0.5, 0.5);
    for (const [d, fill] of LOGO) {
      g.fillStyle = fill;
      g.fill(new Path2D(d));
    }
    g.restore();
    write("Machcone", 534, 28, 600, css.ink, 1, 104);
    ({ g, D, W, H, view, hot, picked, css } = was);
    return out;
  };
  return { picture };
}
