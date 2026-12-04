import test from "node:test";
import assert from "node:assert/strict";
import {
  sidebarNarrow, place, rowHeight, where, base, glyph, tone, avatarFill, avatarInitial, dotFill, marksAreLetters, DEFAULT_COLOR, assignColors, nestWorktrees,
  planMoves, remoteNames, rebuilt, repoName, parseCounts, both, pool, gitInfo, gitTailParts, MARK, PALETTE,
  sidebarWidth, canPruneColors, nameWithoutEmoji, markFill, formatShortcut, spaceMenuItems, nextSwatch, SEARCH_HINT_WIDTH,
} from "../mods/hee-space-list/logic.js";

const sp = (o = {}) => ({ id: "s1", index: 0, name: "herdr", named: false, folder: "/home/x", machine: null, branch: null, active: false, status: null, tabs: [{ id: "tb1" }], ...o });

test("sidebarNarrow: 160px 경계", () => {
  assert.equal(sidebarNarrow({ id: "sidebar", size: { px: 159 } }), true);
  assert.equal(sidebarNarrow({ id: "sidebar", size: { px: 160 } }), false);
  assert.equal(sidebarNarrow({ id: "r", children: [{ id: "sidebar" }] }), false);
  assert.equal(sidebarNarrow(null), false);
});

test("place / where: 첫 터미널 cwd, 없으면 space.folder", () => {
  const ps = [{ tab: "x", cwd: "/other" }, { tab: "tb1", cwd: null }, { tab: "tb1", cwd: "/proj" }];
  assert.equal(place(sp(), ps), "/proj");
  assert.equal(place(sp(), []), "/home/x");
  assert.equal(place(sp({ tabs: undefined }), ps), "/home/x");
  assert.equal(where(sp({ machine: "vps" }), ps), JSON.stringify(["vps", "/proj"]));
  assert.equal(where(sp(), []), JSON.stringify([null, "/home/x"]));
});

test("rowHeight / base", () => {
  assert.equal(rowHeight({ tree: "└─" }), 28);
  assert.equal(rowHeight({ tree: null }), 30);
  assert.equal(base("/a/b/repo///"), "repo");
  assert.equal(base("repo"), "repo");
});

test("glyph / tone", () => {
  assert.equal(glyph("blocked"), "●");
  assert.equal(glyph("done"), "●");
  assert.equal(glyph("working"), "·");
  assert.equal(glyph(null), "·");
  assert.equal(tone({ blocked: "#f00", unknown: "#999" }, "blocked"), "#f00");
  assert.equal(tone({ blocked: "#f00", unknown: "#999" }, "idle"), "#999");
});

test("avatarFill / avatarInitial", () => {
  const t = { ansi9: "#123456" };
  assert.equal(avatarFill("#abcdef", t), "#abcdef");
  assert.equal(avatarFill("ansi6", t), MARK.ansi6);
  assert.equal(avatarFill("ansi9", t), "#123456");
  assert.equal(avatarFill("nope", t), undefined);
  assert.equal(avatarInitial("herdr"), "H");
  assert.equal(avatarInitial("가나"), "가");
  assert.equal(avatarInitial(""), "?");
  assert.equal(avatarInitial("😀x"), "😀"); // 서로게이트 쌍도 한 글자
  assert.equal(avatarInitial("👍🏽 ok"), "👍🏽"); // 피부색
  assert.equal(avatarInitial("🇰🇷 서울"), "🇰🇷"); // 국기
  assert.equal(avatarInitial("1️⃣ one"), "1️⃣"); // keycap
  assert.equal(avatarInitial("👨‍👩‍👧 home"), "👨‍👩‍👧"); // ZWJ 시퀀스
  assert.equal(avatarInitial("1abc"), "1"); // 일반 숫자는 이모지가 아님
});

test("assignColors: 새 space에 가장 덜 쓰인 색, '~'는 건너뜀, 사라진 space 색 제거", () => {
  const a = assignColors([sp({ id: "a" }), sp({ id: "b" }), sp({ id: "h", name: "~" })], {});
  assert.deepEqual(a.kept, { a: "ansi6", b: "ansi3" });
  assert.equal(a.changed, true);
  // 변화 없음
  const same = assignColors([sp({ id: "a" })], { a: "ansi6" });
  assert.equal(same.changed, false);
  assert.deepEqual(same.kept, { a: "ansi6" });
  // 사라진 space
  const gone = assignColors([sp({ id: "a" })], { a: "ansi6", z: "ansi3" });
  assert.deepEqual(gone, { kept: { a: "ansi6" }, changed: true });
  // 모든 색이 한 번씩 쓰이면 첫 색부터 다시
  const full = Object.fromEntries(PALETTE.map((c, i) => [`s${i}`, c]));
  const more = assignColors([...PALETTE.map((_, i) => sp({ id: `s${i}` })), sp({ id: "new" })], full);
  assert.equal(more.kept.new, "ansi6");
  // 입력 colors가 undefined/빈 목록
  assert.deepEqual(assignColors([], undefined), { kept: {}, changed: false });
});

const g = (repo, linked, o = {}) => ({ name: "r", branch: "main", ahead: 0, behind: 0, repo, linked, ...o });

test("nestWorktrees: worktree는 메인 체크아웃 아래로 들어가고 마지막은 └─", () => {
  const list = [
    { w: sp({ id: "1" }), i: 0, g: g("R", false) },
    { w: sp({ id: "2" }), i: 1, g: null },
    { w: sp({ id: "3" }), i: 2, g: g("R", true) },
    { w: sp({ id: "4" }), i: 3, g: g("Q", true) }, // 메인이 없는 linked: 중첩 안 함
    { w: sp({ id: "5" }), i: 4, g: g("R", true) },
  ];
  const out = nestWorktrees(list);
  assert.deepEqual(out.map((r) => [r.w.id, r.tree]), [["1", null], ["3", "├─"], ["5", "└─"], ["2", null], ["4", null]]);
  assert.deepEqual(nestWorktrees([]), []);
});

test("nestWorktrees: 같은 repo의 메인이 둘이어도 worktree는 첫 메인 아래 한 번만", () => {
  const list = [
    { w: sp({ id: "1" }), i: 0, g: g("R", false) },
    { w: sp({ id: "2" }), i: 1, g: g("R", false) },
    { w: sp({ id: "3" }), i: 2, g: g("R", true) },
  ];
  assert.deepEqual(nestWorktrees(list).map((r) => [r.w.id, r.tree]), [["1", null], ["3", "└─"], ["2", null]]);
});

test("planMoves: 이미 순서가 맞으면 없음, 이동은 앞선 이동을 반영한 인덱스", () => {
  const out = (ids) => ids.map((id) => ({ w: sp({ id, machine: id === "c" ? "vps" : null }) }));
  assert.deepEqual(planMoves(["a", "b", "c"], out(["a", "b", "c"])), []);
  assert.deepEqual(planMoves(["a", "b", "c"], out(["c", "a", "b"])), [{ id: "c", index: 1, machine: "vps" }]);
  // c,b,a: c를 1번으로 -> [c,a,b], b를 2번으로 -> [c,b,a], a는 이미 3번
  assert.deepEqual(planMoves(["a", "b", "c"], out(["c", "b", "a"])), [
    { id: "c", index: 1, machine: "vps" },
    { id: "b", index: 2, machine: null },
  ]);
  const input = ["a", "b", "c"];
  planMoves(input, out(["c", "b", "a"]));
  assert.deepEqual(input, ["a", "b", "c"]); // 입력 불변
  assert.deepEqual(planMoves([], []), []);
});

test("remoteNames / rebuilt", () => {
  const rows = [{ w: { machine: "vps" } }, { w: { machine: null } }, { w: { machine: "vps" } }];
  assert.deepEqual(remoteNames(rows, [{ name: "mac2" }, { name: "vps" }], { alpha: {} }), ["alpha", "mac2", "vps"]);
  assert.deepEqual(remoteNames([], [], {}), []);
  assert.equal(rebuilt({ state: "unreachable", why: 'a different core answers there ("abc")' }), true);
  assert.equal(rebuilt({ state: "unreachable", why: "timeout" }), false);
  assert.equal(rebuilt({ state: "connected", why: 'a different core answers there ("abc")' }), false);
  assert.equal(rebuilt(undefined), false);
  assert.equal(rebuilt({ state: "unreachable" }), false);
});

test("repoName / parseCounts", () => {
  assert.equal(repoName("/Users/x/herdr/.git"), "herdr");
  assert.equal(repoName("/srv/git/herdr.git"), "herdr");
  assert.equal(repoName("/srv/git/herdr"), "herdr");
  assert.equal(repoName("/p/project/.bare"), "project");
  assert.equal(repoName("/p/.bare"), "p");
  assert.equal(repoName("/p/.bare.git"), ".bare");
  assert.deepEqual(parseCounts(true, "2\t3\n"), [2, 3]);
  assert.deepEqual(parseCounts(false, ""), [0, 0]);
});

test("gitInfo: 일반 저장소 / linked worktree / detached / upstream 없음", () => {
  const main = gitInfo({ on: null, top: "/p/herdr\n", repo: "/p/herdr/.git\n", branchOk: true, branchOut: "refs/heads/feature/x\n", countsOk: true, countsOut: "1 4\n" });
  assert.deepEqual(main, { name: "herdr", branch: "feature/x", ahead: 1, behind: 4, repo: JSON.stringify([null, "/p/herdr/.git"]), linked: false });
  const wt = gitInfo({ on: "vps", top: "/p/herdr-wt", repo: "/p/herdr/.git", branchOk: false, branchOut: "", countsOk: false, countsOut: "" });
  assert.equal(wt.linked, true);
  assert.equal(wt.branch, "(detached)");
  assert.deepEqual([wt.ahead, wt.behind], [0, 0]);
  assert.equal(wt.repo, JSON.stringify(["vps", "/p/herdr/.git"]));
});

test("gitTailParts: 이름이 말해 주면 생략, master/main 생략, worktree는 repo 생략", () => {
  assert.deepEqual(gitTailParts(g("R", false, { name: "herdr", branch: "spike", ahead: 2, behind: 1 }), null, "other"), { where: "herdr · spike", ahead: 2, behind: 1 });
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "main" }), null, "other").where, "herdr");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "master" }), null, "other").where, "herdr");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "spike" }), null, "HERDR").where, "spike"); // 대소문자 무시
  assert.equal(gitTailParts(g("R", true, { name: "herdr", branch: "spike" }), "└─", "x").where, "spike");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "Spike" }), null, "spike").where, "herdr");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "main" }), null, "herdr").where, "");
  assert.equal(gitTailParts({ name: "r", branch: undefined, ahead: 0, behind: 0 }, null, "x").where, "r · detached");
});

test("gitTailParts: 이모지로 시작하는 이름은 이모지를 뺀 글자로도 비교", () => {
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "spike" }), null, "🚀 spike").where, "herdr");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "spike" }), null, "🚀 Herdr").where, "spike");
  assert.equal(gitTailParts(g("R", false, { name: "herdr", branch: "spike" }), null, "🚀 other").where, "herdr · spike");
});

test("both: 하나가 실패해도 다른 쪽이 끝난 뒤에 거부", async () => {
  let slowDone = false;
  const slow = new Promise((ok) => setTimeout(() => { slowDone = true; ok(2); }, 20));
  await assert.rejects(both(Promise.reject(new Error("x")), slow), /x/);
  assert.equal(slowDone, true);
  assert.deepEqual(await both(Promise.resolve(1), Promise.resolve(2)), [1, 2]);
});

test("pool: 동시 실행은 limit개 이하, 모든 항목을 한 번씩 처리", async () => {
  let running = 0, peak = 0;
  const seen = [];
  await pool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    running++; peak = Math.max(peak, running);
    await new Promise((ok) => setTimeout(ok, 5));
    seen.push(n); running--;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
  await pool([], 3, async () => assert.fail());
});

test("dotFill: #rrggbb는 그대로, 이름은 테마 색, 없으면 기본 색", () => {
  const t = { ansi6: "#060606", ansi9: "#999999" };
  assert.equal(dotFill("#AbCdEf", t), "#AbCdEf");
  assert.equal(dotFill("ansi9", t), "#999999");
  assert.equal(dotFill("ansi6", t), "#060606");
  assert.equal(dotFill("nope", t), t[DEFAULT_COLOR]);
  assert.equal(dotFill(undefined, t), t[DEFAULT_COLOR]);
  assert.equal(dotFill("#abc", t), t[DEFAULT_COLOR]); // 6자리 hex만 색으로 인정
  assert.notEqual(dotFill("ansi6", { ansi6: "#000000" }), MARK.ansi6); // 글자 아바타의 강한 색이 아니다
});

test("marksAreLetters: color일 때만 false", () => {
  assert.equal(marksAreLetters({ space_marks: "color" }), false);
  assert.equal(marksAreLetters({ space_marks: "letter" }), true);
  assert.equal(marksAreLetters({}), true);
  assert.equal(marksAreLetters(undefined), true);
});

test("sidebarWidth: 모르면 넓은 것으로", () => {
  assert.equal(sidebarWidth({ id: "sidebar", size: { px: 220 } }), 220);
  assert.equal(sidebarWidth({ id: "sidebar" }), Infinity);
  assert.equal(sidebarWidth(null), Infinity);
  assert.ok(SEARCH_HINT_WIDTH > 160);
});

test("formatShortcut: mac 기호와 그 외 이름", () => {
  assert.equal(formatShortcut("secondary-k", true), "⌘K");
  assert.equal(formatShortcut("secondary-k", false), "Ctrl K");
  assert.equal(formatShortcut("ctrl-shift-p", true), "⌃⇧P");
  assert.equal(formatShortcut("cmd-alt-left", true), "⌥⌘Left");
  assert.equal(formatShortcut("escape", true), "Esc");
  assert.equal(formatShortcut("ctrl-b c", true), "⌃B, C");
  assert.equal(formatShortcut("ctrl-A", true), "⌃⇧A");
  assert.equal(formatShortcut("ctrl--", true), "⌃-");
  assert.equal(formatShortcut("shift", true), "⇧");
  assert.equal(formatShortcut(undefined, true), "");
});

test("nameWithoutEmoji: 마크가 보여 주는 앞 이모지만 뺀다", () => {
  assert.equal(nameWithoutEmoji("🚀 launch", null), "launch");
  assert.equal(nameWithoutEmoji("🚀launch", null), "launch");
  assert.equal(nameWithoutEmoji("🚀 launch", "└─"), "🚀 launch");
  assert.equal(nameWithoutEmoji("herdr", null), "herdr");
  assert.equal(nameWithoutEmoji("🚀", null), "🚀");
  assert.equal(nameWithoutEmoji("a 🚀", null), "a 🚀");
});

test("canPruneColors: 모든 머신이 읽힌 뒤에만 색을 버린다", () => {
  const ready = [{ name: "local", layout: "ready" }, { name: "vps", layout: "ready" }];
  const known = [{ name: "vps", state: "connected" }];
  assert.equal(canPruneColors(2, ready, known, true), true);
  assert.equal(canPruneColors(0, ready, known, true), false);
  assert.equal(canPruneColors(2, ready, known, false), false);
  assert.equal(canPruneColors(2, [], known, true), false);
  assert.equal(canPruneColors(2, [ready[0], { name: "vps", layout: "loading" }], known, true), false);
  assert.equal(canPruneColors(2, ready, [{ name: "vps", state: "asleep" }], true), false);
  assert.equal(canPruneColors(2, [ready[0]], known, true), false);
});

test("assignColors: prune=false면 사라진 space의 색을 지킨다", () => {
  const colors = { s1: "ansi3", gone: "ansi4" };
  const kept = assignColors([sp()], colors, PALETTE, false);
  assert.equal(kept.kept.gone, "ansi4");
  assert.equal(kept.changed, false);
  const pruned = assignColors([sp()], colors);
  assert.equal("gone" in pruned.kept, false);
  assert.equal(pruned.changed, true);
});

test("markFill: 글자 모드는 MARK, 점 모드는 테마 색", () => {
  const t = { ansi3: "#theme3", ansi6: "#theme6" };
  assert.equal(markFill("ansi3", true, t), MARK.ansi3);
  assert.equal(markFill("ansi3", false, t), "#theme3");
  assert.equal(markFill(undefined, true, t), MARK.ansi6);
  assert.equal(markFill(undefined, false, t), "#theme6");
  assert.equal(markFill("#112233", false, t), "#112233");
});

test("spaceMenuItems: 내장 menu의 항목 순서에 Color가 Close 앞", () => {
  const labels = (g) => spaceMenuItems(g).map((i) => i.label);
  assert.deepEqual(labels(null), ["Rename", "Color", "Close"]);
  assert.deepEqual(labels("main"), ["Rename", "New worktree", "Open worktree", "Color", "Close"]);
  assert.deepEqual(labels("linked"), ["Rename", "New worktree", "Open worktree", "Remove worktree", "Color", "Close"]);
  const close = spaceMenuItems(null).at(-1);
  assert.deepEqual([close.command, close.separated], ["space.close", true]);
  assert.deepEqual(spaceMenuItems("linked").filter((i) => i.kind === "worktree").map((i) => i.action), ["new", "open", "remove"]);
});

test("nextSwatch: 좌우 이동은 돌아 들어간다", () => {
  assert.equal(nextSwatch(-1, "right", 6), 0);
  assert.equal(nextSwatch(-1, "left", 6), 5);
  assert.equal(nextSwatch(5, "right", 6), 0);
  assert.equal(nextSwatch(0, "left", 6), 5);
  assert.equal(nextSwatch(2, "right", 6), 3);
});
