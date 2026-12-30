// What visitors say about a page. Nothing about the sender is stored, and of a map or project page only which kind it was: /privacy says so.
const MAX = 1000,
  PER_DAY = 200,
  YEAR = 365 * 86400; // characters, as in public/feedback.js; messages a day from everybody together, so that nobody can fill the database
const CLEAR = "Clear"; // the answer Yes to "Was this page clear?" has its own 200 a day, so written messages keep their room
const PAGES = ["/", "/u", "/r", "/guide", "/privacy", "other"];
const no = (code, error) => ({ code, body: JSON.stringify({ error }) });
export async function feedback(b, ip, env, now = Math.floor(Date.now() / 1000)) {
  if (!PAGES.includes(b?.page)) return no(400, "Unknown page.");
  // Control characters could change the terminal in which this is read.
  const text =
    typeof b.message === "string"
      ? b.message
          .replace(/\r\n?/g, "\n")
          .replace(/[^\P{Cc}\n]/gu, " ")
          .trim()
      : "";
  if (!text || text.length > MAX) return no(400, `Write between 1 and ${MAX} characters.`);
  if (!(await env.FEEDBACK_LIMITER.limit({ key: ip })).success)
    return no(429, "Too many messages from your network. Try again in a minute.");
  const done = await env.FEEDBACK.batch([
    env.FEEDBACK.prepare(
      "CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT NOT NULL, page TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL)",
    ),
    env.FEEDBACK.prepare("DELETE FROM feedback WHERE site = 'machcone' AND created_at < ?").bind(now - YEAR),
    env.FEEDBACK.prepare(
      `INSERT INTO feedback (site, page, message, created_at) SELECT 'machcone', ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM feedback WHERE site = 'machcone' AND created_at > ?3 - 86400 AND (message = '${CLEAR}') = (?2 = '${CLEAR}')) < ${PER_DAY}`,
    ).bind(b.page, text, now),
  ]);
  return done[2].meta.changes
    ? { code: 201, body: "{}" }
    : no(429, "The box is full for today. Try again tomorrow, or open an issue on GitHub.");
}
