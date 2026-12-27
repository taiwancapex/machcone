// Puts one link on the page. It reads the page's <meta> tags, asks no server, and stores nothing.
const meta = name => document.querySelector(`meta[name="${name}"],meta[property="${name}"]`)?.content || "";
const link = document.createElement("a"), pic = document.createElement("img"); let due = 0;
link.id = "machcone-link"; link.referrerPolicy = "origin"; // Machcone learns that somebody came from GitHub, not from which page.
pic.alt = ""; pic.width = pic.height = 16; pic.src = chrome.runtime.getURL("icon-64.png"); link.append(pic, "Machcone");

function place() { due = 0;
  const to = whereTo(meta, location.pathname); if (!to) return link.remove();
  const project = to.startsWith("/r/"), href = "https://machcone.taiwancapex.com" + to; if (link.href !== href) { link.href = href; link.title = project ? "Who builds this project, and which packages depend on it" : "Which packages depend on this person's merged work"; }
  // Beside the name of the project or below the name of the person. GitHub changes its pages now and then: without such a place the link stands in the corner.
  const spot = project ? [...document.querySelectorAll('nav[aria-label="Breadcrumbs"]')].find(n => n.getClientRects().length && n.closest("header")) : document.querySelector(".vcard-names-container");
  link.className = spot ? project ? "beside" : "below" : "corner";
  if (spot ? spot.nextElementSibling !== link : link.parentNode !== document.body) spot ? spot.after(link) : document.body.append(link);
}
new MutationObserver(() => { due ||= setTimeout(place, 300); }).observe(document.documentElement, { childList: true, subtree: true });
place();
