// "Was this page clear?" at the end of every page, and a link to it at the top.
const MAX = 1000,
  el = (tag, more = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), more);
    e.append(...kids);
    return e;
  };
// Of a map only that it is a map, never whose: the server takes nothing else.
const page = () => {
  const p = location.pathname,
    kind = p.match(/^\/[ur](?=\/)/)?.[0];
  return kind || (p.startsWith("/guide/") ? "/guide" : ["/", "/guide", "/privacy"].includes(p) ? p : "other");
};
const send = async message => {
  try {
    const r = await fetch("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ page: page(), message }),
    });
    return r.ok ? "" : (await r.json().catch(() => ({}))).error || "It could not be sent. Try again.";
  } catch {
    return "The connection failed. Try again.";
  }
};
const box = el("section", { id: "feedback" }),
  ask = el("p", { id: "ask", textContent: "Was this page clear?" }),
  said = el("p", { id: "heard" });
said.setAttribute("role", "status");
box.setAttribute("aria-labelledby", "ask");
const yes = el("button", { type: "button", textContent: "Yes" }),
  no = el("button", { type: "button", textContent: "No, something is unclear" }),
  row = el("div", { className: "answers" }, ask, yes, no);
const thank = words => {
  box.replaceChildren(said);
  said.tabIndex = -1;
  said.textContent = words;
  said.focus();
};
const write = () => {
  if (!row.isConnected) return box.querySelector("textarea")?.focus();
  const text = el("textarea", { id: "say", maxLength: MAX, required: true }),
    button = el("button", { textContent: "Send" }),
    form = el(
      "form",
      {},
      el("label", { htmlFor: "say", id: "ask", textContent: "What is wrong, missing or unclear on this page?" }),
      text,
      el(
        "p",
        {},
        "We store your text, the kind of page and the time. We do not store who you are or whose map it is, so we cannot reply. For an answer, ",
        el("a", {
          href: "https://github.com/taiwancapex/machcone/issues/new",
          rel: "noopener",
          textContent: "open an issue on GitHub",
        }),
        ".",
      ),
      el("div", { className: "answers" }, button, said),
    );
  text.onkeydown = e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form.requestSubmit();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (!text.value.trim()) {
      said.textContent = "Write something first.";
      return text.focus();
    }
    button.disabled = true;
    said.textContent = "Sending";
    const wrong = await send(text.value);
    if (!wrong) return thank("Sent. Thank you, it helps us fix this page.");
    button.disabled = false;
    said.textContent = wrong;
  };
  box.replaceChildren(form);
  text.focus();
};
yes.onclick = async () => {
  yes.disabled = no.disabled = true;
  const wrong = await send("Clear");
  if (!wrong) return thank("Thank you. Good to know.");
  yes.disabled = no.disabled = false;
  said.textContent = wrong;
};
no.onclick = write;
box.append(row, said);
document.querySelector("footer").prepend(box);
const link = el("a", { href: "#feedback", textContent: "Feedback" });
link.onclick = e => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  box.scrollIntoView({ block: "center" });
  write();
};
document.querySelector("header nav")?.append(link);
