"use client";

import { activeDivisionClassNames, subscribeAcademics } from "./store";

/**
 * What a store shows while the school is working in one division ("waax").
 *
 * Every screen reads its store through a hook, so narrowing that one snapshot
 * narrows the lists, totals, exports and prints built from it. The store's own
 * get…State() stays whole for anything that acts on records rather than
 * showing them.
 *
 * The result is remembered per (state, division): useSyncExternalStore compares
 * snapshots by reference, and a fresh object each time would never settle.
 */
export function shownBy<S extends object>(
  narrow: (state: S, classNames: Set<string>) => S,
): (state: S) => S {
  let last: { state: S; names: Set<string>; shown: S } | null = null;
  return (state) => {
    const names = activeDivisionClassNames();
    if (!names) return state;
    if (last?.state !== state || last.names !== names) {
      last = { state, names, shown: narrow(state, names) };
    }
    return last.shown;
  };
}

/** A store's own changes and a change of division both redraw what is shown. */
export function subscribeShown(
  subscribe: (cb: () => void) => () => void,
): (cb: () => void) => () => void {
  return (cb) => {
    const offOwn = subscribe(cb);
    const offAcademics = subscribeAcademics(cb);
    return () => {
      offOwn();
      offAcademics();
    };
  };
}
