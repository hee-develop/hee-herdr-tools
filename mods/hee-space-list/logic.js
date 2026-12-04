// Modified from Herdr's bundled `spaces` mod (Apache License 2.0); see NOTICE.
// hee-space-list의 순수 로직: 위치 키, worktree 중첩 정렬, 이동 계획, 색 배정, git 정보 파싱.
// herdr·gpui 의존 없음. herdr API 결과(spaces(), panes(), machines(), layout())를 인자로 받는다.

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
// A size the layout doesn't give counts as wide (Infinity).
export const sidebarWidth = (root) => find(root, "sidebar")?.size?.px ?? Infinity;
export const sidebarNarrow = (root) => sidebarWidth(root) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
export const rowHeight = ({ tree }) => (tree ? 28 : 30);
export const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
export const base = (path) => path.replace(/\/+$/, "").split("/").pop();

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
export const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
// 색 견본의 툴팁(MARK 색의 이름).
export const SWATCH_NAMES = { ansi6: "Teal", ansi3: "Orange", ansi4: "Blue", ansi5: "Violet", ansi2: "Green", ansi1: "Pink" };

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// 저장된 색 이름 -> 아바타 색. "#..."은 그대로, 이름이면 MARK, 없으면 테마 색.
export function avatarFill(color, t) {
  return color.startsWith("#") ? color : (MARK[color] ?? t[color]);
}

export const DEFAULT_COLOR = "ansi6";

// 색 점의 색(글자 아바타의 avatarFill과 달리 테마 색). "#rrggbb"는 그대로, 이름이면 테마 색, 없으면 기본 색.
export const dotFill = (color, t) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// layout 옵션 space_marks: "color"만 점이고, 옵션이 없는 레이아웃은 글자로 둔다.
export const marksAreLetters = (options) => options?.space_marks !== "color";

// Keep the whole leading emoji in the avatar (skin tones, flags, joined sequences).
// Newer pictographs may be drawn as emoji without VS16. A trailing selector, modifier
// or joiner can signal that we matched only part of a glyph.
export const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
export const avatarInitial = (name) => EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");

// 공간별 색 배정. colors: shared("space.colors"). prune이면 사라진 space의 색은 버리고,
// 새 space("~" 제외)에는 가장 덜 쓰인 팔레트 색을 준다. 반환: { kept, changed }.
export function assignColors(sp, colors, palette = PALETTE, prune = true) {
  const ids = new Set(sp.map((p) => p.id));
  const kept = Object.fromEntries(Object.entries(colors ?? {}).filter(([id]) => !prune || ids.has(id)));
  let changed = Object.keys(kept).length !== Object.keys(colors ?? {}).length;
  for (const p of sp) {
    if (kept[p.id] || p.name === "~") continue;
    const uses = (c) => Object.values(kept).filter((v) => v === c).length;
    kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
    changed = true;
  }
  return { kept, changed };
}

// 사라진 space의 색을 버려도 되는 때: 모든 머신의 layout이 ready이고 머신 목록(hc machine ls)이 읽혔으며
// 거기 적힌 머신이 모두 연결됨(+layout 슬롯 있음). 불러오는 중이거나 재연결 중인 머신의 space는 목록에 없어도 색을 지킨다.
// ms: herdr machines(), known: hc machine ls 결과, loaded: known을 한 번이라도 읽었는지.
export const canPruneColors = (spaceCount, ms, known, loaded) =>
  spaceCount > 0 && loaded && ms.length > 0 && ms.every((m) => m.layout === "ready")
  && known.every((m) => m.state === "connected" && ms.some((slot) => slot.name === m.name));

// 이름에서 마크(아바타나 이모지 마크)가 이미 보여 주는 앞쪽 이모지를 뺀다. worktree 줄(tree)은 마크가 없어 그대로 둔다.
// 이모지만 있는 이름은 비지 않게 그대로 둔다.
export function nameWithoutEmoji(name, tree) {
  const emoji = tree ? undefined : EMOJI.exec(name)?.[0];
  const rest = emoji ? name.slice(emoji.length).trimStart() : name;
  return rest || name;
}

// 마크 색: 글자 모드는 강한 MARK 색, 색 점 모드는 테마 색(점이 쓰는 색). 메뉴의 색 견본도 같은 색을 쓴다.
export const markFill = (color, letters, t) => (letters ? avatarFill(color ?? DEFAULT_COLOR, t) : dotFill(color, t));

// 키 바인딩 문자열("secondary-k")을 화면용 단축키("⌘K")로. Herdr 내장 메뉴의 formatShortcut과 같다.
export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = (text) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map((stroke) => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find((mod) => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter((mod) => held.has(mod)).map((mod) => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// space 우클릭 메뉴의 항목(Herdr 내장 menu의 space 항목 + 색). git: "main" | "linked" | null(저장소 아님/아직 모름).
// kind: command(run), worktree(worktree 대화상자), color(견본 펼침).
export const spaceMenuItems = (git) => [
  { kind: "command", label: "Rename", icon: "square-pen", command: "space.rename" },
  ...(git ? [{ kind: "worktree", label: "New worktree", icon: "git-branch", action: "new" }, { kind: "worktree", label: "Open worktree", icon: "git-branch", action: "open" }] : []),
  ...(git === "linked" ? [{ kind: "worktree", label: "Remove worktree", icon: "git-branch", action: "remove" }] : []),
  { kind: "color", label: "Color", icon: "circle-check" },
  { kind: "command", label: "Close", icon: "x", command: "space.close", separated: true },
];

// 팔레트 견본 좌우 이동: at(-1은 아직 고르지 않음)에서 left/right. 처음 누르면 right는 첫 칸, left는 끝 칸.
export const nextSwatch = (at, key, count) => at < 0 ? (key === "right" ? 0 : count - 1) : (at + (key === "right" ? 1 : count - 1)) % count;

// 검색 줄의 단축키 힌트를 보여 줄 최소 폭.
export const SEARCH_HINT_WIDTH = 210;

// Spaces in order, each worktree space moved under its main checkout's.
// list: [{ w, i, g }] (g: git info or null). 반환: [{ w, i, g, tree }].
export function nestWorktrees(list) {
  const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
  const nested = (r) => r.g?.linked && mains.has(r.g.repo);
  const out = [];
  const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
  for (const r of list) {
    if (nested(r)) continue;
    out.push({ ...r, tree: null });
    if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
    placed.add(r.g.repo);
    const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
    kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
  }
  return out;
}

// Simulate the batch so later indexes include earlier moves.
// order: 현재 space id 순서, out: nestWorktrees 결과. 반환: [{ id, index(1부터), machine }] (실행 순서대로).
export function planMoves(order, out) {
  const cur = [...order];
  const moves = [];
  for (let i = 0; i < out.length; i++) {
    const from = cur.indexOf(out[i].w.id);
    if (from === i) continue;
    moves.push({ id: out[i].w.id, index: i + 1, machine: out[i].w.machine ?? null });
    cur.splice(i, 0, cur.splice(from, 1)[0]);
  }
  return moves;
}

// 머신 그룹 이름: 로컬이 아닌 머신들(정렬, 중복 제거).
export const remoteNames = (rows, machineList, reconnecting) =>
  [...new Set([...rows.map((r) => r.w.machine).filter(Boolean), ...machineList.map((m) => m.name), ...Object.keys(reconnecting)])].sort();

export function rebuilt(machine) {
  return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
}

// git 저장소 이름: repo는 공통 .git 경로. .git이 든 폴더, bare 저장소 자신의 이름,
// 숨은 bare 저장소(<project>/.bare)를 담은 폴더 순으로 이름을 정한다.
export function repoName(repo) {
  if (repo.endsWith("/.git")) return base(repo.slice(0, -5));
  const own = base(repo);
  return own === ".bare" ? base(repo.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
}

// 모두 끝난 뒤에 결과(또는 첫 실패)를 돌려준다: 하나가 실패해도 나머지 실행이 끝나기 전에는 이 장소가 끝난 것이 아니다.
export async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// items를 limit개씩만 동시에 처리한다(앱의 열린 파일 수와 머신당 exec 수 한도를 넘지 않게).
export async function pool(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

// `git rev-list --left-right --count HEAD...@{upstream}` 결과(성공 시 stdout)에서 [ahead, behind].
export const parseCounts = (ok, stdout) => (ok ? stdout.trim().split(/\s+/).map(Number) : [0, 0]);

// 한 장소의 git 정보. top/repo: rev-parse 출력(개행 포함 가능), branch: symbolic-ref 결과.
export function gitInfo({ on, top, repo, branchOk, branchOut, countsOk, countsOut }) {
  top = top.replace(/\n$/, "");
  repo = repo.replace(/\n$/, "");
  const [ahead, behind] = parseCounts(countsOk, countsOut);
  return {
    name: repoName(repo),
    branch: branchOk ? branchOut.trim().replace(/^refs\/heads\//, "") : "(detached)",
    ahead,
    behind,
    repo: JSON.stringify([on, repo]),
    linked: repo !== `${top}/.git`,
  };
}

// 이름 뒤에 붙는 꼬리 정보: 저장소/브랜치(이름이 이미 말하면 생략, master/main 생략)와 ahead/behind.
export function gitTailParts(g, tree, name) {
  const raw = g.branch ?? "detached";
  const fullName = name.toLowerCase();
  const emoji = EMOJI.exec(name)?.[0];
  const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
  const same = (a) => {
    const text = a.toLowerCase();
    return text === fullName || text === label;
  };
  const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
  const repo = tree || same(g.name) ? "" : g.name;
  return { where: [repo, branch].filter(Boolean).join(" · "), ahead: g.ahead, behind: g.behind };
}
