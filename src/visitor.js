/** An IPv6 customer has a whole /64, so that is what counts as one visitor. */
export function visitor(ip) {
  if (!ip.includes(":")) return ip;
  const [a, b = ""] = ip.split("::"),
    l = a ? a.split(":") : [],
    r = b ? b.split(":") : [];
  return [...l, ...(ip.includes("::") ? Array(Math.max(0, 8 - l.length - r.length)).fill("0") : []), ...r]
    .slice(0, 4)
    .map(x => parseInt(x, 16).toString(16))
    .join(":");
}
/** The /48 around an IPv6 visitor, which one customer can also have whole; nothing for IPv4. */
export const network = v => (v.includes(":") ? v.split(":").slice(0, 3).join(":") + "/48" : null);
