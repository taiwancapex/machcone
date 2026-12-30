import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const dir = new URL("../extension/", import.meta.url),
  read = f => readFileSync(new URL(f, dir), "utf8"),
  box = vm.createContext({});
vm.runInContext(read("where.js"), box);
const R = "octolytics-dimension-repository_",
  U = "octolytics-dimension-user_login",
  go = (tags, path) => box.whereTo(n => tags[n] || "", path);
test("the extension links public projects and people, never a private project or an organisation", () => {
  const open = { [R + "nwo"]: "Pallets/click", [R + "public"]: "true", [U]: "Pallets" },
    person = { "profile:username": "simonw", [U]: "simonw" };
  for (const p of ["/pallets/click", "/Pallets/click/pull/3", "/pallets/click/"])
    assert.equal(go(open, p), "/r/Pallets/click", p);
  assert.equal(go({ ...open, [R + "public"]: "false" }, "/pallets/click"), null);
  assert.equal(go({ ...open, [R + "public"]: "" }, "/pallets/click"), null);
  assert.equal(go(open, "/pallets/flask"), null, "tags of the page before");
  assert.equal(go(open, "/settings"), null);
  assert.equal(go({ ...open, [R + "nwo"]: 'a/b"c' }, '/a/b"c'), null);
  assert.equal(go(person, "/simonw"), "/u/simonw");
  assert.equal(go(person, "/other"), null);
  assert.equal(go({ "profile:username": "pallets" }, "/pallets"), null);
  assert.equal(go({}, "/"), null);
});
test("the extension asks for no permission, reads github.com only and sends nothing", () => {
  const m = JSON.parse(read("manifest.json"));
  assert.deepEqual(
    Object.keys(m).filter(k => /permission|background|externally|web_accessible/.test(k)),
    ["web_accessible_resources"].filter(k => k in m),
  );
  assert.deepEqual(m.content_scripts[0].matches, ["https://github.com/*"]);
  assert.doesNotMatch(read("link.js") + read("where.js"), /fetch|XMLHttp|sendBeacon|innerHTML|storage|cookie/);
  for (const f of [...m.content_scripts[0].js, ...m.content_scripts[0].css, ...Object.values(m.icons)])
    assert.ok(readFileSync(new URL(f, dir)).length, f);
});
