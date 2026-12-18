// ask-selection 순수 로직: 선택 범위 정규화, 터미널 행에서 텍스트 추출, 장식 문자 정리, 인용 형식.
// herdr API를 부르지 않아 node --test로 시험한다.

// 질문 팝업을 띄울 세션 프로그램(terminals()[i].program.key). Claude Code는 "claude", Antigravity CLI는 "antigravity"다. Codex는 대상이 아니다.
export const TARGET_PROGRAMS = ["claude", "antigravity", "agy"];
export const READ_CHUNK = 128;
// 마우스 업 직후 Herdr가 선택을 갱신할 시간을 기다린다.
export const SETTLE_MS = 60;
// 요청·팝업 상태를 확인하는 주기(ms).
export const TICK_MS = 250;
export const REQUEST_KEY = "ask-selection.request";

export const CLIP_BACKUP_SCRIPT = "LC_CTYPE=UTF-8 /usr/bin/pbpaste";
export const CLIP_WRITE_SCRIPT = 'printf "%s" "$1" | LC_CTYPE=UTF-8 /usr/bin/pbcopy';

/** 대상 터미널(terminals()의 한 항목)이 Claude Code 또는 agy 세션인지. */
export function isTargetTerminal(term) {
  const key = term?.program?.key;
  return typeof key === "string" && TARGET_PROGRAMS.includes(key);
}

function before(a, b) { return a.row < b.row || (a.row === b.row && a.col < b.col); }

/** 끝점이 뒤집혀 있어도 start가 앞이 되게 정렬한다. 없으면 null. */
export function normalizeSelection(sel) {
  if (!sel?.start || !sel?.end) return null;
  return before(sel.end, sel.start) ? { start: sel.end, end: sel.start } : { start: sel.start, end: sel.end };
}

/** 드래그로 만든 범위 선택인가: 선택이 있고 시작과 끝이 다르다. */
export function isRangeSelection(sel) {
  const n = normalizeSelection(sel);
  return !!n && (n.start.row !== n.end.row || n.start.col !== n.end.col);
}

/** 선택이 바뀌었는지 비교하는 키. */
export function selectionKey(terminal, sel) {
  const n = normalizeSelection(sel);
  return n ? `${terminal}:${n.start.row}:${n.start.col}-${n.end.row}:${n.end.col}` : null;
}

// 한 행의 셀에서 [c0, c1] 열(끝 포함)에 걸친 글자를 모은다. 빈 셀은 공백, wide 문자는 두 열을 차지한다(자리 칸 셀은 없다).
export function sliceRow(cells, c0, c1) {
  let col = 0;
  let out = "";
  for (const cell of cells) {
    const width = cell.wide ? 2 : 1;
    if (col + width - 1 >= c0 && col <= c1) out += cell.text === "" ? " " : cell.text;
    col += width;
    if (col > c1) break;
  }
  return out;
}

/**
 * 선택 범위의 텍스트를 만든다.
 * @param {{start:{row:number,col:number},end:{row:number,col:number}}} sel
 * @param {{cells:{text:string,wide:boolean}[],wrapped:boolean}[]} rows start.row부터 end.row까지의 행
 * 이어진(wrapped) 행은 줄바꿈 없이 붙이고, 논리 줄의 끝 공백은 자른다.
 */
export function extractSelectionText(sel, rows) {
  const n = normalizeSelection(sel);
  if (!n) return "";
  const lines = [];
  let cur = "";
  rows.forEach((r, i) => {
    const row = n.start.row + i;
    const c0 = row === n.start.row ? n.start.col : 0;
    const c1 = row === n.end.row ? n.end.col : Infinity;
    cur += sliceRow(r.cells, c0, c1);
    // 마지막 행이거나 다음 행으로 이어지지 않으면 줄을 끝낸다.
    if (!r.wrapped || row === n.end.row) {
      lines.push(cur.replace(/\s+$/, ""));
      cur = "";
    }
  });
  if (cur) lines.push(cur.replace(/\s+$/, ""));
  return lines.join("\n");
}

// 줄 앞 마커는 같은 폭의 공백으로 바꿔, 이어지는 들여쓴 줄과 열이 맞은 채 공통 들여쓰기로 걷어낸다.
const MARKER = /^(\s*)[⏺●⎿]/;
const RULE_ONLY = /^[\s─━═╭╮╰╯┌┐└┘├┤┬┴┼╌╍┄┅]+$/;
const BAR = "│┃";

function stripBorders(line) {
  const t = line.trimEnd();
  const first = t.trimStart()[0];
  if (!first || !BAR.includes(first)) return line;
  const inner = t.trimStart().slice(1);
  const last = inner[inner.length - 1];
  const hasInnerBar = (s) => [...s].some((c) => BAR.includes(c));
  if (last && BAR.includes(last)) {
    const mid = inner.slice(0, -1);
    // 안쪽에 다른 세로선이 있으면 표 행이라 그대로 둔다.
    return hasInnerBar(mid) ? line : mid.replace(/^ /, "").replace(/ $/, "");
  }
  return hasInnerBar(inner) ? line : inner.replace(/^ /, "");
}

/**
 * Claude Code·agy 화면의 장식 문자를 걷어낸다: 줄 앞 ⏺ ● ⎿, 상자 테두리 │ ╭─╮ ╰─╯.
 * 표 행(안쪽에 세로선이 더 있는 줄)과 본문은 건드리지 않는다. 남은 줄의 공통 들여쓰기는 걷어낸다.
 */
export function cleanDecorations(text) {
  const kept = [];
  for (const raw of String(text).split("\n")) {
    if (RULE_ONLY.test(raw) && raw.trim() !== "") continue;
    let line = stripBorders(raw);
    line = line.replace(MARKER, "$1 ");
    kept.push(line.replace(/\s+$/, ""));
  }
  const indents = kept.filter((l) => l.trim() !== "").map((l) => l.match(/^ */)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  const lines = kept.map((l) => l.slice(Math.min(cut, l.length - l.trimStart().length)));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
}

/** 각 줄 앞에 `> `를 붙이고 끝에 빈 줄을 둔다. 빈 줄은 `>`로 쓴다. 내용이 없으면 null. */
export function quoteText(text) {
  const body = String(text).replace(/\r/g, "");
  if (body.trim() === "") return null;
  return body.split("\n").map((l) => (l === "" ? ">" : `> ${l}`)).join("\n") + "\n\n";
}

/** 선택 텍스트 -> 입력창에 붙일 인용문. 정리 후 비면 null. */
export function buildQuote(rawText) {
  return quoteText(cleanDecorations(rawText));
}

/** 선택 범위를 128행 이하 조각으로 나눈다: [{from, count}]. */
export function rowChunks(sel, chunk = READ_CHUNK) {
  const n = normalizeSelection(sel);
  if (!n) return [];
  const out = [];
  for (let from = n.start.row; from <= n.end.row; from += chunk) out.push({ from, count: Math.min(chunk, n.end.row - from + 1) });
  return out;
}

/** 팝업 위치: 놓은 지점 약간 아래·오른쪽. 창 끝에서는 팝업이 잘리지 않게 안쪽으로 당긴다. */
export function popupPosition(pos, win, size, zoom = 1) {
  const z = zoom > 0 ? zoom : 1;
  let x = pos.x / z + 6;
  let y = pos.y / z + 10;
  if (win?.width) x = Math.min(x, win.width / z - size.width - 8);
  if (win?.height) y = Math.min(y, win.height / z - size.height - 8);
  return { x: Math.max(4, Math.round(x)), y: Math.max(4, Math.round(y)) };
}
