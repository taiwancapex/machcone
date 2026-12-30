// The picture on the front page that explains how to read a map. Writes it between the marks in public/index.html.
// It is an invented account, so that nobody stands on the front page as the example of a person.
import { readFileSync, writeFileSync } from "node:fs";
const W = 560,
  H = 450,
  C = [272, 222],
  out = [],
  f = v => +v.toFixed(1);
// angle, distance, radius, own, packages as dots, colour, open issue
const P = [
  [-128, 118, 9, 0, 190, "CARGO"],
  [-62, 122, 12, 0, 95, "NPM"],
  [-14, 128, 7, 1, 26, "NPM"],
  [28, 112, 5, 0, 0, "", 1],
  [66, 118, 10, 0, 60, "PYPI"],
  [112, 116, 6, 0, 0],
  [152, 128, 8, 0, 34, "PYPI", 1],
  [196, 112, 5, 1, 0],
];
const lines = [],
  marks = [];
for (const [a, len, r, own, dots, eco, issue] of P) {
  const t = (a * Math.PI) / 180,
    x = C[0] + Math.cos(t) * len,
    y = C[1] + Math.sin(t) * len,
    R = 3.5 * Math.sqrt(dots) + 5;
  lines.push(`<path class="l${own ? "" : " w"}" d="M${C}L${f(x)} ${f(y)}"/>`);
  if (dots) {
    const X = x + Math.cos(t) * (R + r + 16),
      Y = y + Math.sin(t) * (R + r + 16);
    let d = "";
    lines.push(`<path class="l" d="M${f(x)} ${f(y)}L${f(X - Math.cos(t) * R)} ${f(Y - Math.sin(t) * R)}"/>`);
    for (let i = 0; i < dots; i++) {
      const q = 3.5 * Math.sqrt(i + 0.5),
        b = i * 2.39996;
      d += `M${f(X + q * Math.cos(b))} ${f(Y + q * Math.sin(b))}h.01`;
    }
    marks.push(`<path class="d ${eco}" d="${d}"/>`);
  }
  if (issue) {
    const X = f(x + Math.cos(t + 0.9) * 34),
      Y = f(y + Math.sin(t + 0.9) * 34);
    lines.push(`<path class="i" d="M${f(x)} ${f(y)}L${X} ${Y}"/>`);
    marks.push(`<path class="o" d="M${X} ${f(Y - 7)}l7 7l-7 7l-7 -7z"/>`);
  }
  marks.push(`<circle class="${own ? "own" : "p"}" cx="${f(x)}" cy="${f(y)}" r="${r}"/>`);
}
out.push(...lines, ...marks, `<circle class="me" cx="${C[0]}" cy="${C[1]}" r="19"/>`);
const html = `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${out.join("")}</svg>`,
  file = new URL("../public/index.html", import.meta.url),
  page = readFileSync(file, "utf8");
if (!/<!--legend-->[^]*<!--\/legend-->/.test(page)) throw new Error("no marks in index.html");
writeFileSync(
  file,
  page.replace(/<!--legend-->[^]*<!--\/legend-->/, () => `<!--legend-->${html}<!--/legend-->`),
);
