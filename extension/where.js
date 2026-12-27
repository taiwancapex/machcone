/** The path on Machcone for a page of GitHub, from the page's own <meta> tags, or null.
 *  A private project never gets a link, because its name would leave GitHub with the click. An organisation has no map. */
function whereTo(meta, path) {
  const at = path.toLowerCase().split("/"), project = meta("octolytics-dimension-repository_nwo"), person = meta("profile:username");
  // GitHub changes pages without loading them anew, so tags can still speak of the page before.
  if (project) return meta("octolytics-dimension-repository_public") === "true" && /^[\w-]+\/[\w.-]+$/.test(project) && project.toLowerCase() === `${at[1]}/${at[2]}` ? `/r/${project}` : null;
  return person && /^[\w-]+$/.test(person) && meta("octolytics-dimension-user_login") === person && at[1] === person.toLowerCase() && !at[2] ? `/u/${person}` : null;
}
