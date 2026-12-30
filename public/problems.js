// Problems at Nullcline, a site by the maker of Machcone: which ones a page suggests, and in what words. The pages must say whose they are.
const AT = "https://nullcline.taiwancapex.com";
export const PROBLEMS = {
  CARGO: {
    language: "Rust",
    url: `${AT}/hutter#warmups`,
    title: "Rebuild an exact file from 1,023 bytes",
    text: "That is the limit for a WebAssembly decoder and its data together. There is a starter in Rust, and a verifier compares every byte on your computer.",
  },
  NPM: {
    language: "JavaScript",
    url: `${AT}/life#join`,
    title: "Build a spaceship in the Game of Life",
    text: "Start with a small one that flies straight. The verifier is plain JavaScript and runs your pattern until its shape is back.",
  },
  PYPI: {
    language: "Python",
    url: `${AT}/sim#run`,
    title: "Run three cells of a shared simulation",
    text: "The worker needs git and Python, and no packages. A cell counts once two GitHub accounts get the same result.",
  },
};
/** The one for somebody whose languages are not known yet: it takes the least time. */
export const ANY = PROBLEMS.PYPI;
/** One problem for every registry on the map, the most common registry first. Without any, the quick one. */
export function problemsFor(d) {
  const seen = {},
    add = (system, c) => {
      if (Object.hasOwn(PROBLEMS, system || "")) seen[system] = (seen[system] || 0) + c;
    };
  for (const p of d.projects) add(p.packages[0]?.system, p.own ? 1 : p.prs);
  if (!Object.keys(seen).length) for (const o of d.wanted?.openings || []) add(o.system, 1);
  const found = Object.keys(seen).sort((a, b) => seen[b] - seen[a] || a.localeCompare(b));
  return found.length
    ? found.map(system => ({ system, ...PROBLEMS[system] }))
    : [{ ...ANY, system: null, language: null }];
}
