// Limits, errors and small helpers that the parts of the Worker share.
import { BATCH } from "./counts.js";

export const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;
/** All limits, and how long things are kept. */
export const RULES = {
  calls: 40, // outside requests per alarm; Workers Free allows 50 per invocation
  together: 3, // maps made side by side; they share the calls of one alarm, and most of a map is waiting for GitHub
  perJob: 800, // questions per map that it can do without; what is left after that is not counted, and the map says so
  recount: 5 * MIN,
  recountCalls: 20, // the weekly count of the record: one small step in this time, and only while nobody waits for a map
  counts: 240,
  recountCounts: 120, // questions to ecosyste.ms in an hour, which allows 300 to an address; the record leaves the rest to visitors
  countGap: 1000, // ms between two of them, which never run side by side: its maintainer asked for no bursts
  recountPackages: BATCH, // packages in one step of the weekly count: as many as one question holds
  rounds: 6, // alarms before a long map lets the next one go first
  queue: 200,
  perHour: 10,
  perDay: 15,
  perNetwork: 25,
  checksPerHour: 10,
  renew: 10 * MIN,
  fresh: DAY,
  cardAge: 7 * DAY,
  cardQueue: 20,
  keep: 30 * DAY,
  deps: 3 * DAY,
  failed: 10 * MIN,
  tries: 5,
  value: 1_800_000,
  countDays: 400,
  countMost: 5000,
  answer: 16_000_000,
  since: 1798643249121, // a map made before this is shown as an old one while a new one is made: move it when a map gets a new part
};
// An error with `stop` ends this run of a map, not the map.
/** This alarm has used its calls; go on in the next one. */
export class Pause extends Error {
  stop = true;
}
export class Later extends Error {
  stop = true;
  constructor(until) {
    super("GitHub asked to wait");
    this.until = until;
  }
}
export class Wait extends Error {
  stop = true;
  constructor(until) {
    super("ecosyste.ms has to wait");
    this.until = until;
  }
}
export class TooLarge extends Error {}
/** GitHub gave up on this question. */
export class Busy extends Error {}

export const wait = ms => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : null);
export const hash = async s =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
export const says = (code, error, more = {}) => ({ code, body: JSON.stringify({ error, ...more }) });

/** Reads an answer without letting a huge one fill the memory that all visitors share. */
export async function readJson(r) {
  const parts = [],
    text = new TextDecoder();
  let size = 0;
  for await (const c of r.body || []) {
    size += c.byteLength;
    if (size > RULES.answer) throw new TooLarge("answer too large");
    parts.push(text.decode(c, { stream: true }));
  }
  return JSON.parse(parts.join("") + text.decode());
}
