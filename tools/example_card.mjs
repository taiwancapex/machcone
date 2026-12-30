// Writes the README card of an invented account to docs/, for pages that describe the card. No real person stands there as the example.
import { writeFileSync } from "node:fs";
import { card } from "../src/card.js";
const brief = {
  login: "example",
  name: "An invented account",
  merged: 14,
  repos: 5,
  top: [
    { name: "example-parser", system: "NPM", total: 24310 },
    { name: "example-client", system: "PYPI", total: 9120 },
    { name: "example-hash", system: "CARGO", total: 3480 },
  ],
};
for (const theme of ["light", "dark"])
  writeFileSync(new URL(`../docs/card-${theme}.svg`, import.meta.url), card(brief, theme) + "\n");
