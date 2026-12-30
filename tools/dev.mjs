// The Worker on this computer with real data. GitHub is asked through the signed-in `gh`, so no token is copied anywhere.
import http from "node:http";
import { spawn } from "node:child_process";
const port = +process.argv[2] || 8846,
  proxy = port + 1;
http
  .createServer((q, s) => {
    const p = spawn("gh", ["api", "graphql", "--input", "-"], { windowsHide: true });
    let out = "",
      asked = "";
    const t = Date.now();
    q.on("data", c => (asked += c));
    q.pipe(p.stdin);
    p.stdin.on("error", () => {});
    p.stdout.setEncoding("utf8").on("data", c => (out += c));
    p.stderr.resume();
    p.on("error", () => {
      s.writeHead(502);
      s.end();
    });
    p.on("close", () => {
      console.log(
        `GitHub ${Date.now() - t} ms, ${Math.round(out.length / 1024)} KB, ${asked.length > 3000 ? "long " : ""}${(asked.match(/HEAD:packages\/|HEAD:package.json|label:|pageInfo|user\(login|nameWithOwner/) || ["?"])[0]}${out.includes('"errors"') ? " " + out.slice(out.indexOf('"errors"'), out.indexOf('"errors"') + 300) : ""}`,
      );
      s.writeHead(out ? 200 : 502, { "content-type": "application/json" });
      s.end(out);
    });
  })
  .listen(proxy, "127.0.0.1");
spawn(
  "npx wrangler dev",
  [
    "--port",
    port,
    "--ip",
    "127.0.0.1",
    "--var",
    "EXAMPLES:-",
    "--var",
    `GITHUB_URL:http://127.0.0.1:${proxy}`,
    "--var",
    "GITHUB_TOKEN:local",
  ],
  { shell: true, stdio: "inherit" },
).on("close", c => process.exit(c));
