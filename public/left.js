// Tells our own server that a link to one of our other sites was followed: which site, and nothing about the page it was on.
const SITES = {
  "taiwancapex.com": "taiwancapex",
  "nullcline.taiwancapex.com": "nullcline",
  "hindcast.taiwancapex.com": "hindcast",
};
const left = e => {
  const a = e.target.closest?.("a[href]"),
    to = a && Object.hasOwn(SITES, a.hostname) && SITES[a.hostname];
  if (to && e.button < 2)
    fetch("/api/left", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to }),
    }).catch(() => {});
};
addEventListener("click", left);
addEventListener("auxclick", left); // auxclick: the middle button opens a new tab
