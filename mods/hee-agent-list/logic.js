// Modified from Herdr's bundled `agents` mod (Apache License 2.0); see NOTICE.
// hee-agent-list의 순수 로직. herdr·gpui를 import하지 않으므로 node에서 그대로 테스트할 수 있다.
// herdr API 결과(agents(), panes(), spaces(), terminals(), layout())를 인자로 받는다.

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
export const sidebarNarrow = (root) => (find(root, "sidebar")?.size?.px ?? Infinity) < 160;

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

export function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

// 탭 이름이 비었거나 프로그램 이름이면 터미널 실시간 제목(경로·user@host·프로그램명 제목 제외)을 쓴다.
export function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
export const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
export const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
// `listed`: Map address -> status of agents().
export const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Stamps agents whose state changed. Done and idle count as one: looking at a
// finished agent turns done into idle, and looking isn't the agent doing anything.
// `changed`: { [address]: { s, at } }. Returns { changed, dirty } (a new object; the input is untouched).
export function trackChanges(changed, list, now) {
  const next = { ...changed };
  let dirty = false;
  for (const a of list) {
    const s = a.status === "done" ? "idle" : a.status;
    if (next[a.address]?.s === s) continue;
    next[a.address] = { s, at: now };
    dirty = true;
  }
  if (!dirty) return { changed, dirty: false };
  // Gone and old: the list alone is empty right after a start.
  const listed = new Set(list.map((a) => a.address));
  for (const [k, c] of Object.entries(next)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete next[k];
  return { changed: next, dirty: true };
}

export const rankOf = (a) => RANK[a.status] ?? 0;

// Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
// `all`: terminals().
export function buildTree(all, addr, lead = []) {
  const kids = all.filter((k) => k.parent === addr && k.state === "live");
  return kids.flatMap((k, i) => {
    const last = i === kids.length - 1;
    return [
      { t: k, lines: [...lead, last ? "└" : "├"] },
      ...buildTree(all, k.address, [...lead, last ? "" : "│"]),
    ];
  });
}

// Addresses of agents that a tree already shows (they get no row of their own).
export function nestedAddresses(list, all) {
  return new Set(list.flatMap((a) => buildTree(all, a.address).map((s) => s.t.address)));
}

export function countByTab(list) {
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  return counts;
}

// address -> the most urgent rank among the agent itself and its sub-agents.
// A helper's done is its own row's news: it doesn't pull a working parent out of Working.
export function urgencyMap(list, all, listed) {
  const kidRank = (k) => { const s = kidStatus(k, listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
  return new Map(list.map((a) => [a.address, Math.max(rankOf(a), ...buildTree(all, a.address).map((s) => kidRank(s.t)))]));
}

// Saved state may be damaged: fall back to empty rather than fail the whole list.
export function parseChanged(raw) {
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function parsePins(raw) {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Priority view order: urgency, then most recently changed, then newest.
// `since(a)`: when the agent's state last changed (ms).
export function sortByPriority(list, urgency, since) {
  return [...list].sort((x, y) => urgency.get(y.address) - urgency.get(x.address) || since(y) - since(x) || y.seq - x.seq);
}

// The most urgent status among `statuses` (null when empty).
export function topStatus(statuses) {
  return statuses.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
}

// 행 이름 계산: label(탭 이름 또는 에이전트 제목)과 detail(번호만인 이름 제외, 같은 space에서 겹치면 되살림).
// `tabs`: Map tab id -> TabInfo, `leads`: leadPanes(panes()), `tabCounts`: countByTab(list).
export function computeLabels(list, tabs, leads, tabCounts) {
  const labels = new Map(list.map((a) => {
    const tab = tabs.get(a.tab);
    const many = tabCounts.get(a.tab) > 1;
    return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
  }));
  const label = (a) => labels.get(a.address);
  const detail = new Map(list.map((a) => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
  const seen = {};
  for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
  for (const a of list) {
    if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
  }
  return { labels, detail };
}

// An agent on another machine (`vps/t7`) says which.
export const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// 행에 보일 이름. full: space 이름도 따로 표시하는 행(priority·pinned).
export function rowName({ full, more, spaceName, label, programName }) {
  return full ? (more ?? spaceName) : more ?? (/^\d+$/.test(label) ? programName || label : label);
}

// Groups in list order: spaces (grouped) or priority sections. Agents of a
// space are next to each other in agents(), so neighbours make a group.
export function groupAgents(pinned, rest, urgency, byPriority) {
  const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
  for (const a of rest) {
    const r = urgency.get(a.address) || RANK.idle;
    const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
    if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
    else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
  }
  return groups;
}

// Keep offline pins until their terminal returns; returns the addresses still pending
// and the terminals whose pin must be (re)written now.
// `migrating`: Set of addresses already asked (the caller adds `toPin` to it).
export function pendingPinsAfter(pendingPins, all, migrating) {
  const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
  const toPin = [];
  const pending = pendingPins.filter((address) => {
    const terminal = listed.get(address);
    if (!terminal) return true;
    if (terminal.labels?.["herdr.pinned"]) return false;
    if (!migrating.has(address) && !toPin.includes(address)) toPin.push(address);
    return true;
  });
  return { pending, toPin };
}

// "Agents 12 · 2 need you": the count is agents() as a whole. Only the grouped view has
// no "Needs you" section, so only there the heading says how many need you.
export function agentCounts(list, grouped) {
  return { count: list.length, needs: grouped ? list.filter((a) => a.status === "blocked").length : 0 };
}

export const needsLabel = (n) => `${n} ${n === 1 ? "needs" : "need"} you`;

// Agent address -> helpers folded (true) or shown (false), as the person last chose.
// Saved state may be damaged: fall back to empty.
export function parseHelperChoices(raw) {
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

// A helper that needs you keeps its parent's helpers open. Without a choice, the layout's
// `helpers` option decides. `subs`: buildTree() result, `listed`: Map address -> status.
export const helpersForced = (subs, listed) => subs.some((s) => kidStatus(s.t, listed) === "blocked");

export function helpersFolded({ choice, option, forced }) {
  return Boolean(choice ?? option === "folded") && !forced;
}

// Choices of agents that are gone and have no age record either: a fold lives as long as
// the agent's age record does. Returns { choices, dirty } (a new object when dirty).
export function pruneHelperChoices(choices, listed, changed) {
  const stale = Object.keys(choices).filter((a) => !listed.has(a) && !(a in changed));
  if (!stale.length) return { choices, dirty: false };
  const next = { ...choices };
  for (const a of stale) delete next[a];
  return { choices: next, dirty: true };
}

// In the priority view the Idle section starts folded; only a saved "true" opens it.
export const IDLE_SECTION = `sec-${RANK.idle}`;
export const idleOpenFrom = (raw) => raw === "true";
export const isIdleSection = (id, byPriority) => byPriority && id === IDLE_SECTION;

// Row tooltip: space · detail · machine, empty parts left out.
export const rowTooltip = (a, detail, machine) => [a.space_name, detail, machine].filter(Boolean).join(" · ");

export const railTooltip = (a) => `${a.space_name} · ${a.tab_name}`;
