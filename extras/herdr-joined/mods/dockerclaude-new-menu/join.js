// Which spaces show as one: a space on another machine joins a space on this
// computer when
// - it is on a dockerclaude container (`dockerclaude-<space>`) and has the same
//   id: dockerclaude starts claude in a space on the container with the id of
//   the Herdr space it was run from; or
// - both are named, with the same name (any machine).
// The same file is in each dockerclaude-* mod folder; keep them equal (install.sh checks).

import { spaces, run, focused, home, shared, setShared } from "herdr";

export const CONTAINER_PREFIX = "dockerclaude-";

// Shared state: host space id -> the spaces of its group, most recently shown
// first (an older version kept just the last one's id).
const LAST = "dockerclaude.last";
// Ids kept per host: plenty for a host and its containers.
const KEEP = 8;

// A remote space's id without its "<machine>/" prefix.
const bare = (id) => id.slice(id.indexOf("/") + 1);

/** The space on this computer that remote space `s` joins, or null. */
export function hostOf(s, all) {
  if (!s?.machine) return null;
  const container = s.machine.startsWith(CONTAINER_PREFIX);
  return all.find((h) => !h.machine && ((container && bare(s.id) === h.id) || (h.named && s.named && h.name === s.name))) ?? null;
}

/** The spaces shown together with `space`: its host first, then the joined
 *  ones in sidebar order. Just [space] when it joins nothing. */
export function group(all, space) {
  if (!space) return [];
  const host = space.machine ? hostOf(space, all) : space;
  if (!host) return [space];
  return [host, ...all.filter((s) => s.machine && hostOf(s, all)?.id === host.id)];
}

/** The spaces that get a sidebar row (all but the joined ones), in order. */
export function rows(all) {
  return all.filter((s) => !hostOf(s, all));
}

/** The ids LAST has for host `id`, most recently shown first. */
const lastOf = (last, id) => [].concat(last[id] ?? []);

/** `joined` (a group) ordered by when each was shown, most recent first
 *  (`order`: its host's ids from LAST); never-shown ones last, in group order. */
function byRecent(joined, order = lastOf(shared(LAST) ?? {}, joined[0].id)) {
  const at = (s) => (order.includes(s.id) ? order.indexOf(s.id) : order.length);
  return [...joined].sort((a, b) => at(a) - at(b));
}

// The shown space as of the last render, and the rest of its group, most
// recently shown first: where to go if it closes. Kept per mod, in memory:
// after a restart, containers' spaces come in late, which mustn't look like a
// close. Each mod that calls remember() notices a close itself; they pick the
// same space.
let before = null;
// The space.select sent after a close, until that space shows (or a second
// passes): the space Herdr picked meanwhile is not noted as shown.
let asked = null;

/** Call it from render, with spaces(). Notes which space of the shown group
 *  is shown, for enter(); it writes only when that changes. When the shown
 *  space closes (its last tab closed, its agent exited), Herdr shows the next
 *  space in its order; this shows the rest of the group instead, the one shown
 *  last, at its own selected tab. Returns true while it is switching to it:
 *  what shows now is about to change. */
export function remember(all) {
  const shown = all.find((s) => s.active);
  if (asked) {
    if (shown?.id !== asked.id && Date.now() < asked.until && all.some((s) => s.id === asked.id)) return true;
    asked = null;
  }
  if (before && before.id !== shown?.id && !all.some((s) => s.id === before.id)) {
    const next = before.rest.map((id) => all.find((s) => s.id === id)).find(Boolean);
    before = null;
    if (next && next.id !== shown?.id) {
      asked = { id: next.id, until: Date.now() + 1000 };
      run("space.select", { id: next.id });
      return true;
    }
  }
  const joined = group(all, shown);
  if (joined.length < 2) {
    before = null;
    return false;
  }
  const last = shared(LAST) ?? {};
  const host = joined[0].id;
  let order = lastOf(last, host);
  if (order[0] !== shown.id) {
    order = [shown.id, ...order.filter((id) => id !== shown.id)].slice(0, KEEP);
    // Forget closed host spaces. Members that are gone may be on a container
    // that is only away for now: enter() skips them.
    const hosts = new Set(all.filter((s) => !s.machine).map((s) => s.id));
    const kept = Object.fromEntries(Object.entries(last).filter(([id]) => hosts.has(id)));
    setShared(LAST, { ...kept, [host]: order });
  }
  before = { id: shown.id, rest: byRecent(joined, order).slice(1).map((s) => s.id) };
  return false;
}

/** Shows row `s` (a space with a sidebar row) as it was left: the space of
 *  its group shown last, which shows its own selected tab. */
export function enter(s) {
  run("space.select", { id: byRecent(group(spaces(), s))[0].id });
}

/** Like space.next (1) and space.prev (-1), through the sidebar's rows, wrapping. */
export function stepSpace(by) {
  const all = spaces(), list = rows(all);
  if (!list.length) return;
  const at = list.findIndex((s) => s.id === group(all, all.find((s) => s.active))[0]?.id);
  enter(list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]);
}

/** Like space.select {index}: the sidebar's nth row (from 1). */
export function selectSpace(n) {
  const s = rows(spaces())[n - 1];
  if (s) enter(s);
}

/** A new space, like `space.new`. Herdr makes it on the shown space's machine;
 *  while that is a dockerclaude container, make it on this computer instead, in
 *  the host folder the container shows under /mnt (or the joined space's
 *  folder, or home). */
export function newSpace() {
  const all = spaces(), shown = all.find((s) => s.active);
  if (!shown?.machine?.startsWith(CONTAINER_PREFIX)) return run("space.new");
  const cwd = focused()?.cwd ?? "";
  const folder = cwd.startsWith("/mnt/") ? cwd.slice(4) : hostOf(shown, all)?.folder || home();
  run("space.new", { machine: "", folder });
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

/** The most urgent status of the spaces in `list` (blocked > done > working > idle), or null. */
export function urgent(list) {
  return list.map((s) => s.status).reduce((a, b) => ((RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a), null);
}
