// What ecosyste.ms knows about packages: how many others name one as a dependency, and which repository it comes from. deps.dev counted this until 14 December 2026; for versions published since then it has no answer.
// ecosyste.ms counts each package that names the other one directly in any of its releases, for development too. Packages that need it only through others are not in there.
export const SOURCE = "ecosyste.ms",
  LICENCE = "CC BY-SA 4.0",
  LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
/** Its maintainer asked for an address to write to in here. */
export const AGENT = "machcone (https://machcone.taiwancapex.com; mailto:research@taiwancapex.com)";
export const BATCH = 100; // packages in one question, the most that it takes
const REGISTRY = { NPM: "npmjs.org", PYPI: "pypi.org", CARGO: "crates.io", MAVEN: "repo1.maven.org" },
  SYSTEM = Object.fromEntries(Object.entries(REGISTRY).map(([k, v]) => [v, k]));
const same = (system, name) => (system === "PYPI" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name);
export const idOf = ({ system, name }) => `${system} ${same(system, name)}`;
/** The package in the form that all registries share: https://github.com/package-url/purl-spec */
export const purlOf = ({ system, name }) =>
  `pkg:${system.toLowerCase()}/${same(system, name)
    .split(system === "MAVEN" ? ":" : "/")
    .map(encodeURIComponent)
    .join("/")}`;
/** owner/project from the address of a repository on GitHub, else null. */
export const repoOf = url =>
  String(url ?? "").match(
    /^(?:git\+)?https?:\/\/(?:www\.)?github\.com\/([\w-]+\/[\w.-]+?)(?:\.git)?(?:[/#?]|$)/i,
  )?.[1] || null;
/** The packages in an answer, by idOf(). The same name can be in other registries as well, such as mirrors, and these are left out. */
export function packagesIn(answer) {
  if (!Array.isArray(answer)) throw new Error("ecosyste.ms sent something else than a list");
  const out = new Map();
  for (const p of answer) {
    const system = SYSTEM[p?.registry?.name];
    if (system && typeof p.name === "string" && Number.isInteger(p.dependent_packages_count))
      out.set(idOf({ system, name: p.name }), { total: p.dependent_packages_count, repo: repoOf(p.repository_url) });
  }
  return out;
}
