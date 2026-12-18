import test from "node:test";
import assert from "node:assert/strict";
import {
  isTargetTerminal, normalizeSelection, isRangeSelection, selectionKey, sliceRow, extractSelectionText,
  cleanDecorations, quoteText, buildQuote, rowChunks, popupPosition,
} from "../mods/ask-selection/logic.js";

const cells = (s) => [...s].map((c) => ({ text: c === " " ? "" : c, wide: /[\u3131-\uD79D]/.test(c) }));
const row = (s, wrapped = false) => ({ cells: cells(s), wrapped });
const p = (r, c) => ({ row: r, col: c });

test("isTargetTerminal: Claude Code와 Antigravity만 대상", () => {
  assert.equal(isTargetTerminal({ program: { key: "claude" } }), true);
  assert.equal(isTargetTerminal({ program: { key: "antigravity" } }), true);
  assert.equal(isTargetTerminal({ program: { key: "codex" } }), false);
  assert.equal(isTargetTerminal({ program: { key: "shell" } }), false);
  assert.equal(isTargetTerminal({}), false);
  assert.equal(isTargetTerminal(null), false);
});

test("normalizeSelection·isRangeSelection·selectionKey: 뒤집힌 끝점 정렬과 드래그 판정", () => {
  const rev = { start: p(5, 3), end: p(2, 7) };
  assert.deepEqual(normalizeSelection(rev), { start: p(2, 7), end: p(5, 3) });
  assert.deepEqual(normalizeSelection({ start: p(1, 1), end: p(1, 4) }), { start: p(1, 1), end: p(1, 4) });
  assert.equal(normalizeSelection(null), null);
  assert.equal(isRangeSelection(rev), true);
  assert.equal(isRangeSelection({ start: p(1, 1), end: p(1, 1) }), false);
  assert.equal(isRangeSelection(null), false);
  assert.equal(selectionKey("t2", rev), "t2:2:7-5:3");
  assert.equal(selectionKey("t2", { start: p(2, 7), end: p(5, 3) }), selectionKey("t2", rev));
  assert.equal(selectionKey("t2", null), null);
});

test("sliceRow: 끝점 포함, wide 문자는 두 열", () => {
  const c = cells("ab 한글 cd");
  assert.equal(sliceRow(c, 0, 1), "ab");
  assert.equal(sliceRow(c, 3, 6), "한글");
  // 열 3-4는 '한', 5-6은 '글'
  assert.equal(sliceRow(c, 5, 6), "글");
  assert.equal(sliceRow(c, 0, 100), "ab 한글 cd");
});

test("extractSelectionText: 여러 행, 줄 끝 공백 제거, 이어진 행은 붙임", () => {
  const rows = [row("hello world   "), row("second line"), row("third")];
  assert.equal(extractSelectionText({ start: p(10, 6), end: p(12, 2) }, rows), "world\nsecond line\nthi");
  const wrapped = [row("long line that wraps ", true), row("onto next   ")];
  assert.equal(extractSelectionText({ start: p(0, 0), end: p(1, 100) }, wrapped), "long line that wraps onto next");
  // 끝점이 앞서도 같은 결과
  assert.equal(extractSelectionText({ start: p(1, 100), end: p(0, 0) }, wrapped), "long line that wraps onto next");
});

test("cleanDecorations: Claude Code 장식 문자와 공통 들여쓰기 정리", () => {
  assert.equal(cleanDecorations("⏺ 첫 줄\n  이어지는 줄"), "첫 줄\n이어지는 줄");
  assert.equal(cleanDecorations("  ⎿  출력 한 줄\n     다음 줄"), "출력 한 줄\n다음 줄");
  assert.equal(cleanDecorations("╭──────╮\n│ 상자 안 │\n╰──────╯"), "상자 안");
  assert.equal(cleanDecorations("│ 열린 상자"), "열린 상자");
});

test("cleanDecorations: 과하게 지우지 않는다", () => {
  // 표 행과 코드, 본문 안의 ● · ─ 는 그대로
  assert.equal(cleanDecorations("│ a │ b │"), "│ a │ b │");
  assert.equal(cleanDecorations("- ● 본문 중간 ● 기호"), "- ● 본문 중간 ● 기호");
  assert.equal(cleanDecorations("a --- b"), "a --- b");
  assert.equal(cleanDecorations("    indented code\n      deeper"), "indented code\n  deeper");
  assert.equal(cleanDecorations("x\n\n\n\ny"), "x\n\ny");
  assert.equal(cleanDecorations("\n\n  \n"), "");
});

test("quoteText·buildQuote: 줄마다 '> ', 끝에 빈 줄, 빈 줄은 '>'", () => {
  assert.equal(quoteText("a\nb"), "> a\n> b\n\n");
  assert.equal(quoteText("a\n\nb"), "> a\n>\n> b\n\n");
  assert.equal(quoteText("   \n"), null);
  assert.equal(buildQuote("⏺ 안녕\n  하세요"), "> 안녕\n> 하세요\n\n");
  assert.equal(buildQuote("╭──╮\n╰──╯"), null);
});

test("rowChunks: 128행 단위로 나눈다", () => {
  assert.deepEqual(rowChunks({ start: p(5, 0), end: p(7, 3) }), [{ from: 5, count: 3 }]);
  assert.deepEqual(rowChunks({ start: p(0, 0), end: p(299, 0) }), [{ from: 0, count: 128 }, { from: 128, count: 128 }, { from: 256, count: 44 }]);
  assert.deepEqual(rowChunks({ start: p(300, 0), end: p(10, 0) }).map((c) => c.from), [10, 138, 266]);
  assert.deepEqual(rowChunks(null), []);
});

test("popupPosition: 놓은 지점 근처, 창 안쪽으로 보정", () => {
  assert.deepEqual(popupPosition({ x: 100, y: 200 }, null, { width: 168, height: 36 }), { x: 106, y: 210 });
  assert.deepEqual(popupPosition({ x: 990, y: 790 }, { width: 1000, height: 800 }, { width: 168, height: 36 }), { x: 824, y: 756 });
  assert.deepEqual(popupPosition({ x: 0, y: 0 }, null, { width: 168, height: 36 }), { x: 6, y: 10 });
});
