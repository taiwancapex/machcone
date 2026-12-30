import { loginFrom } from "./words.js";
const who = document.querySelector("#who"),
  said = document.querySelector("#said"),
  form = document.querySelector("#out");
who.value = new URLSearchParams(location.search).get("u") || "";
form.onsubmit = async e => {
  e.preventDefault();
  const action = e.submitter?.value || "remove",
    buttons = form.querySelectorAll("button");
  buttons.forEach(b => (b.disabled = true));
  said.textContent = "Checking the public gists";
  try {
    const d = await (
      await fetch("/api/opt-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ u: loginFrom(who.value) || who.value.trim(), action }),
      })
    ).json();
    said.textContent = d.done || d.error;
  } catch {
    said.textContent = "The connection failed. Try again.";
  } finally {
    buttons.forEach(b => (b.disabled = false));
  }
};
