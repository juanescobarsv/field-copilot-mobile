import { compareHlc, maxHlc, receiveHlc, tickHlc, type Hlc } from "./hlc.js";
import type { Mutation } from "./mutation.js";
import { MAX_CLOCK_SKEW_MS, type PulledRecord } from "./sync-protocol.js";

/** The newest write in a pull, or undefined when it holds none. */
export function newestPulledHlc(records: PulledRecord[]): Hlc | undefined {
  return records
    .flatMap((r) => Object.values(r.registers))
    .flatMap((reg) => Object.values(reg.byNode))
    .reduce<Hlc | undefined>((best, e) => (best ? maxHlc(best, e.hlc) : e.hlc), undefined);
}

/**
 * Moves a device clock past a write it has just pulled, so the next edit here orders after it.
 * The wall time of the device is not read: it may be wrong, and the next edit reads it anyway.
 */
export function observeHlc(local: Hlc, remote: Hlc): Hlc {
  return compareHlc(remote, local) > 0 ? receiveHlc(local, remote, remote.wall) : local;
}

/**
 * Gives queued edits the server refuses as too far ahead a new time, in the order they were made.
 * Earlier acceptable edits keep theirs: the server may already hold them. `floor` is the newest
 * write this device pulled or had accepted; a corrected edit must stay above it, or the server
 * would drop it as older than what it replaces. Returns the device clock to continue from.
 */
export function restampSkewed(
  queued: Mutation[],
  floor: Hlc,
  serverNow: number,
): { restamped: Mutation[]; clock: Hlc } {
  let clock = floor;
  const restamped: Mutation[] = [];
  for (const m of queued) {
    if (restamped.length === 0 && m.hlc.wall <= serverNow + MAX_CLOCK_SKEW_MS) {
      clock = maxHlc(clock, m.hlc);
      continue;
    }
    clock = tickHlc({ ...clock, node: m.hlc.node }, serverNow);
    restamped.push({ ...m, hlc: clock });
  }
  return { restamped, clock };
}
