import test from "node:test";
import assert from "node:assert/strict";
import { find, tabProgram, tabLabel, tabText, lightsPadding, panelIsOn, wheelAmount, clampScroll, tabSpans, revealScroll, thumbRect, dragScroll } from "../mods/hee-tab-bar/logic.js";

const prog = (o = {}) => ({ key: "claude", name: "Claude Code", icon: "i.svg", tint: true, tile: null, color: null, shell: false, agent: true, ...o });
const shell = prog({ key: "shell", name: "zsh", agent: false, shell: true, icon: "sh.svg" });
const pane = (o = {}) => ({ pane: "p1", terminal: "t1", tab: "tb1", title: "", cwd: null, branch: null, status: null, app: null, program: shell, focused: false, zoomed: false, movable: false, ...o });
const tab = (o = {}) => ({ id: "tb1", name: "tb1", named: false, active: true, zoomed: false, status: null, ...o });

test("find", () => {
  const root = { id: "r", children: [{ id: "a", children: [{ id: "deep" }] }] };
  assert.equal(find(root, "deep").id, "deep");
  assert.equal(find(root, "x"), null);
  assert.equal(find(undefined, "x"), null);
});

test("tabProgram: 에이전트 pane 우선, 없으면 첫 pane, pane 없으면 undefined", () => {
  const ps = [pane({ pane: "a", program: shell }), pane({ pane: "b", program: prog() }), pane({ pane: "c", tab: "other", program: prog({ name: "X" }) })];
  assert.equal(tabProgram(tab(), ps).name, "Claude Code");
  assert.equal(tabProgram(tab(), [ps[0]]).name, "zsh");
  assert.equal(tabProgram(tab({ id: "none" }), ps), undefined);
  assert.equal(tabProgram(tab(), []), undefined);
});

test("tabLabel: 이름 없는 탭은 에이전트 제목(앞 기호 제거)", () => {
  const ps = [pane({ program: prog(), title: "✳ Fix login bug" })];
  assert.equal(tabLabel(tab({ name: "1" }), ps), "Fix login bug");
  assert.equal(tabLabel(tab({ name: "1" }), [pane({ program: prog(), title: "[ ! ] Fix login" })]), "Fix login");
  assert.equal(tabLabel(tab({ name: "1" }), [pane({ program: prog(), title: "[draft] notes" })]), "[draft] notes");
});

test("tabLabel: 직접 붙인 이름은 그대로, 프로그램 이름 그대로인 에이전트 탭은 제목을 따라간다", () => {
  const ps = [pane({ program: prog(), title: "Fix login bug" })];
  assert.equal(tabLabel(tab({ name: "docs", named: true }), ps), "docs");
  assert.equal(tabLabel(tab({ name: "Claude Code", named: true }), ps), "Fix login bug");
  // 에이전트가 아닌 쉘 탭은 Herdr 이름이어도 제목을 따라가지 않는다
  const sh = [pane({ program: shell, title: "building", focused: true })];
  assert.equal(tabLabel(tab({ name: "zsh", named: true }), sh), "zsh");
  // 제목이 없으면 이름 그대로
  assert.equal(tabLabel(tab({ name: "Claude Code", named: true }), [pane({ program: prog(), title: "" })]), "Claude Code");
});

test("tabLabel: 경로형·user@host·프로그램명·터미널 id 제목은 건너뛰고 자동 이름은 프로그램 이름으로", () => {
  for (const title of ["C:\\Users\\hee", "hee@mac:~/proj", "~/proj", "/usr/bin", "✳ ~/proj", "Claude Code", "claude", "t1", "", "✳ "]) {
    const ps = [pane({ program: prog(), title })];
    assert.equal(tabLabel(tab({ name: "2" }), ps), "Claude Code", JSON.stringify(title));
  }
  // 쉘 pane: 포커스된 pane이 lead
  const sh = [pane({ program: shell, title: "hee@mac: ~", focused: true })];
  assert.equal(tabLabel(tab({ name: "1" }), sh), "zsh");
});

test("tabLabel: pane이 없으면 이름 없는 탭은 Terminal, 직접 붙인 이름은 그대로", () => {
  assert.equal(tabLabel(tab({ name: "4" }), []), "Terminal");
  assert.equal(tabLabel(tab({ name: "dev", named: true }), []), "dev");
});

test("tabLabel: 포커스 없는 쉘 pane은 lead가 아니라 제목이 무시된다", () => {
  const ps = [pane({ program: shell, title: "building", focused: false })];
  assert.equal(tabLabel(tab({ name: "1" }), ps), "zsh");
  assert.equal(tabLabel(tab({ name: "1" }), [pane({ program: shell, title: "building", focused: true })]), "building");
});

test("tabText: 줌 표시", () => {
  assert.equal(tabText(tab({ zoomed: true }), "x"), "x Z");
  assert.equal(tabText(tab(), "x"), "x");
});

test("lightsPadding: macOS 무타이틀바만 계산, 나머지는 10", () => {
  const root = { traffic_lights: [76, 12], children: [{ id: "sidebar", size: { px: 100 } }] };
  const mac = { platform: "macos", titlebar: "none", fullscreen: false };
  assert.equal(lightsPadding(root, mac, 1), Math.max(10, (76 + 64) / 1 - 100)); // 40
  assert.equal(lightsPadding(root, mac, 2), 10); // (140/2) - 100 < 10
  assert.equal(lightsPadding({ ...root, children: [{ id: "sidebar", hidden: true, size: { px: 100 } }] }, mac, 1), 140);
  assert.equal(lightsPadding({ traffic_lights: [76, 12] }, mac, 1), 140); // 사이드바 없음
  assert.equal(lightsPadding(root, { ...mac, fullscreen: true }, 1), 10);
  assert.equal(lightsPadding(root, { ...mac, platform: "windows" }, 1), 10);
  assert.equal(lightsPadding(root, { ...mac, titlebar: "system" }, 1), 10);
  assert.equal(lightsPadding({ children: [] }, mac, 1), 10); // traffic_lights 없음
  assert.equal(lightsPadding(root, null, 1), 10);
});

test("panelIsOn", () => {
  assert.equal(panelIsOn({ hidden: false }, { active: "files" }, "files"), true);
  assert.equal(panelIsOn({ hidden: true }, { active: "files" }, "files"), false);
  assert.equal(panelIsOn({ hidden: false }, { active: "graph" }, "files"), false);
  assert.equal(panelIsOn(null, { active: "files" }, "files"), false);
  assert.equal(panelIsOn({ hidden: false }, null, "files"), false);
});

test("wheelAmount: 더 크게 움직인 축을 쓴다(세로 휠도 가로로)", () => {
  assert.equal(wheelAmount({ x: 0, y: -40 }), -40);
  assert.equal(wheelAmount({ x: -30, y: 5 }), -30);
  assert.equal(wheelAmount({ x: 3, y: -3 }), -3);
  assert.equal(wheelAmount(undefined), 0);
});

test("clampScroll: 0..(content - viewport)", () => {
  assert.equal(clampScroll(-10, 500, 200), 0);
  assert.equal(clampScroll(400, 500, 200), 300);
  assert.equal(clampScroll(120, 500, 200), 120);
  assert.equal(clampScroll(50, 100, 200), 0);
});

test("tabSpans: 간격을 넣어 탭 위치와 전체 폭을 구한다", () => {
  assert.deepEqual(tabSpans([100, 50, 80], 3), { spans: [[0, 100], [103, 153], [156, 236]], content: 236 });
  assert.deepEqual(tabSpans([], 3), { spans: [], content: 0 });
});

test("revealScroll: 보이면 그대로, 밖이면 최소 이동, 화면보다 넓으면 왼쪽 맞춤", () => {
  assert.equal(revealScroll(100, [150, 250], 200), 100);
  assert.equal(revealScroll(100, [40, 90], 200), 40);
  assert.equal(revealScroll(0, [300, 380], 200), 180);
  assert.equal(revealScroll(0, [300, 600], 200), 300);
  assert.equal(revealScroll(70, undefined, 200), 70);
  assert.equal(revealScroll(70, [0, 10], 0), 70);
});

test("thumbRect: 넘칠 때만, 폭은 비율(최소 24), 끝에서 오른쪽 끝", () => {
  assert.equal(thumbRect(0, 200, 200), null);
  assert.equal(thumbRect(0, 100, 0), null);
  assert.deepEqual(thumbRect(0, 400, 200), { left: 0, width: 100 });
  assert.deepEqual(thumbRect(200, 400, 200), { left: 100, width: 100 });
  assert.equal(thumbRect(0, 10000, 200).width, 24);
});

test("dragScroll: thumb 이동을 스크롤 거리로 바꾸고 범위를 자른다", () => {
  assert.equal(dragScroll(0, 50, 400, 200, 100), 100);
  assert.equal(dragScroll(0, 500, 400, 200, 100), 200);
  assert.equal(dragScroll(100, -500, 400, 200, 100), 0);
});
