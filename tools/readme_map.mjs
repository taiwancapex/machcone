// docs/map-light.svg and docs/map-dark.svg: the front page's picture of an invented account, with its colours inside, for the README. Run after tools/legend.mjs.
import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("..", import.meta.url),
  svg = readFileSync(new URL("public/index.html", root), "utf8").match(/<!--legend-->(<svg[\s\S]*?<\/svg>)/)[1];
const css = (land, ink, stream, npm, pypi, cargo) =>
  `<style>.l{stroke:${stream};stroke-width:1.4;opacity:.7}.w{stroke-width:3}.i{stroke:${ink};stroke-width:1.4;stroke-dasharray:3 3}.p{fill:${stream}}.own{fill:${land};stroke:${stream};stroke-width:2.4}.me{fill:${ink}}path.o{fill:${land};stroke:${ink};stroke-width:2}.d{stroke-width:3.4;stroke-linecap:round}.NPM{stroke:${npm}}.PYPI{stroke:${pypi}}.CARGO{stroke:${cargo}}</style><rect width="560" height="450" rx="6" fill="${land}"/>`;
for (const [name, ...c] of [
  ["light", "#F8FAFA", "#122C38", "#2F7F92", "#1F5FB8", "#B87A00", "#B8326F"],
  ["dark", "#183240", "#E4EEF0", "#5FB4C4", "#3F8FE0", "#C9921A", "#D44A86"],
])
  writeFileSync(
    new URL(`docs/map-${name}.svg`, root),
    svg.replace(
      /^<svg([^>]*)>/,
      (_, a) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="450"${a.replace(' aria-hidden="true"', "")}>${css(...c)}`,
    ),
  );
