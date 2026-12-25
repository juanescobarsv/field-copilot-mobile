export type Hlc = { wall: number; counter: number; node: string };

export function compareHlc(a: Hlc, b: Hlc): number {
  if (a.wall !== b.wall) return a.wall < b.wall ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  if (a.node === b.node) return 0;
  return a.node < b.node ? -1 : 1;
}

export function receiveHlc(local: Hlc, remote: Hlc, nowMs: number): Hlc {
  const wall = Math.max(local.wall, remote.wall, nowMs);
  const fromLocal = wall === local.wall;
  const fromRemote = wall === remote.wall;
  let counter = 0;
  if (fromLocal && fromRemote) counter = Math.max(local.counter, remote.counter) + 1;
  else if (fromLocal) counter = local.counter + 1;
  else if (fromRemote) counter = remote.counter + 1;
  return { wall, counter, node: local.node };
}

export function tickHlc(prev: Hlc, nowMs: number): Hlc {
  if (nowMs > prev.wall) return { wall: nowMs, counter: 0, node: prev.node };
  return { wall: prev.wall, counter: prev.counter + 1, node: prev.node };
}

export const maxHlc = (a: Hlc, b: Hlc): Hlc => (compareHlc(a, b) >= 0 ? a : b);
