// The picture for a README. It is made from a finished map only: asking for a card never starts new work for a stranger's name.
import { unitFor, usedBy, big, n, s } from "../public/words.js";
const esc = t =>
  String(t).replace(
    /[^\x09\x20-\ud7ff\ue000-\ufffd]|[<>&"']/g,
    c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c] || "",
  );
const cut = (t, most) => {
  const c = [...String(t)];
  return c.length > most ? c.slice(0, most - 1).join("") + "…" : c.join("");
};
const LIGHT =
  "--bg:#F8FAFA;--ink:#122C38;--soft:#4C6570;--line:#C3D0D4;--mark:#0B2545;--wave:#1D4ED8;--NPM:#1F5FB8;--PYPI:#B87A00;--CARGO:#B8326F;--MAVEN:#286400";
const DARK =
  "--bg:#10242F;--ink:#E4EEF0;--soft:#A0B7BF;--line:#31505E;--mark:#E4EEF0;--wave:#5B8DEF;--NPM:#3F8FE0;--PYPI:#C9921A;--CARGO:#D44A86;--MAVEN:#648232";
const LOGO = [
  ["mark", "M 17.809 75.191 A 41 41 0 0 1 75.791 17.209 Z"],
  ["mark", "M 81.238 23.962 A 40.5 40.5 0 0 1 23.962 81.238 L 30.114 75.086 A 31.8 31.8 0 0 0 75.086 30.114 Z"],
  ["wave", "M 71.55 33.65 A 26.8 26.8 0 0 1 33.65 71.55 L 39.801 65.399 A 18.1 18.1 0 0 0 65.399 39.801 Z"],
];
const W = 480;
const coloursOf = theme =>
  theme === "dark"
    ? `:root{${DARK}}`
    : theme === "light"
      ? `:root{${LIGHT}}`
      : `:root{${LIGHT}}@media(prefers-color-scheme:dark){:root{${DARK}}}`;
const text = (x, y, c, t, more = "") => `<text x="${x}" y="${y}" class="${c}"${more}>${esc(t)}</text>`;
const frame = (H, theme, label, inside) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><style>${coloursOf(theme)}text{font:15px "Segoe UI",Ubuntu,"Helvetica Neue",sans-serif;fill:var(--ink)}.title{font-size:20px;font-weight:600}.soft{fill:var(--soft)}.small{font-size:12.5px}.count{font-weight:600}.mark{fill:var(--mark)}.wave{fill:var(--wave)}</style><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="6" fill="var(--bg)" stroke="var(--line)"/>${inside}<g transform="translate(${W - 52} 10) scale(.34)">${LOGO.map(([c, d]) => `<path class="${c}" d="${d}"/>`).join("")}</g></svg>`;

/** The card of a project: who builds on it and how many people had work merged there. */
export function projectCard(d, theme) {
  const title = !d ? "Who builds this project" : d.top ? big(usedBy(d.top.total, d.top.name, d.source)) : d.repo;
  const line = !d
      ? "This project has no page right now"
      : `${d.least ? "At least " : ""}${s(d.people, "person has", "people have")} merged work here`,
    fits = cut(title, 48);
  return frame(
    76,
    theme,
    `${title}. ${line}.`,
    text(20, 34, "title", fits, [...fits].length > 38 ? ' style="font-size:16px"' : "") + text(20, 58, "soft", line),
  );
}

const wide = t =>
  [...t].reduce((w, c) => w + (/[\d]/.test(c) ? 7 : /[ ,.il]/.test(c) ? 4 : /[mw+]/.test(c) ? 9.4 : 6.7), 0);
/** One line for the badges of a README: packages that depend on the project, else the people whose work it merged. textLength keeps the words inside in every font. */
export function badge(d) {
  const [left, right] = !d
    ? ["Machcone", "no page yet"]
    : d.top?.total
      ? ["used by", `${n(d.top.total)}${d.source ? "" : "+"} package${d.top.total === 1 ? "" : "s"}`]
      : ["merged work", `${n(d.people)}${d.least ? "+" : ""} ${d.people === 1 ? "person" : "people"}`];
  const a = Math.round(wide(left)),
    b = Math.round(wide(right)),
    split = a + 30,
    W = split + b + 14,
    say = !d
      ? "Machcone has no page of this project yet"
      : d.top?.total
        ? big(usedBy(d.top.total, d.top.name, d.source))
        : `${d.least ? "At least " : ""}${s(d.people, "person has", "people have")} merged work here`;
  const words = (x, len, t) => `<text x="${x}" y="14" textLength="${len}">${esc(t)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="20" viewBox="0 0 ${W} 20" role="img" aria-label="${esc(say)}"><title>${esc(say)}</title><style>text{font:11px Verdana,"DejaVu Sans",Geneva,sans-serif;fill:#fff}</style><clipPath id="c"><rect width="${W}" height="20" rx="3"/></clipPath><g clip-path="url(#c)"><path fill="#33454E" d="M0 0h${split}v20H0z"/><path fill="#1D4ED8" d="M${split} 0h${W - split}v20h-${W - split}z"/></g><g transform="translate(5 2.5) scale(.15)" fill="#fff">${LOGO.map(([, p]) => `<path d="${p}"/>`).join("")}</g>${words(23, a, left)}${words(split + 7, b, right)}</svg>`;
}

/** `brief` is what the Desk keeps next to a map; without one the card only names the site. */
export function card(brief, theme) {
  const rows = brief?.top || [],
    unit = unitFor(Math.max(1, ...rows.map(r => r.total)), 90),
    H = rows.length ? 104 + rows.length * 26 + 30 : 104;
  const title = brief ? cut(brief.name || brief.login, 34) : "Where your code went",
    line = brief
      ? brief.merged
        ? `${s(brief.merged, "pull request")} merged into ${brief.more ? "more than " : ""}${s(brief.repos, "project")} of others`
        : "Open source work of this account"
      : "This account has no map right now";
  const body = rows
    .map((r, i) => {
      const y = 112 + i * 26,
        dots = Math.round(r.total / unit);
      let d = "";
      for (let k = 0; k < dots; k++) d += `M${190 + Math.floor(k / 3) * 5} ${y - 9 + (k % 3) * 5}h.01`;
      return (
        text(20, y, "name", cut(r.name, 22)) +
        (dots
          ? `<path d="${d}" stroke="var(--${r.system})" stroke-width="3.6" stroke-linecap="round"/>`
          : `<circle cx="190" cy="${y - 4}" r="1.8" fill="none" stroke="var(--${r.system})"/>`) +
        text(W - 20, y, "count", n(r.total), ' text-anchor="end"')
      );
    })
    .join("");
  const foot = rows.length
    ? text(
        20,
        H - 16,
        "soft small",
        brief.source
          ? `Packages that name what ${cut(brief.login, 39)} worked on`
          : `At least this many packages depend on projects ${cut(brief.login, 39)} worked on`,
      )
    : "";
  return frame(
    H,
    theme,
    `${title}: ${line}. ${rows.map(r => `${r.name}, ${brief.source ? "" : "at least "}${n(r.total)} dependent packages`).join("; ")}`,
    text(20, 38, "title", title) +
      text(20, 62, "soft", line) +
      `<path d="M20 80H${W - 20}" stroke="var(--line)"/>` +
      body +
      foot,
  );
}
