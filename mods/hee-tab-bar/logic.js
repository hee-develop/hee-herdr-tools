// Modified from Herdr's bundled `sheet-tabs` mod (Apache License 2.0); see NOTICE.
// hee-tab-bar의 순수 로직: 탭 이름·아이콘 프로그램 결정, 신호등 여백 계산. herdr·gpui 의존 없음.

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// 탭 아이콘용 프로그램: 탭의 에이전트 pane, 없으면 첫 pane의 program. ps: panes().
export function tabProgram(tab, ps) {
  return ps.find((p) => p.tab === tab.id && p.program?.agent)?.program ?? ps.find((p) => p.tab === tab.id)?.program;
}

// 맨 앞 상태 기호를 지우되 여는 괄호·따옴표는 남긴다. "[ ! ] " 접두도 지운다.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// 탭 이름: Herdr가 이름을 붙인 탭(이름 없음, 또는 이름이 프로그램 이름 그대로인 에이전트 탭)은
// 에이전트가 보고한 제목(Claude Code의 세션 이름)을 따라간다. 직접 붙인 이름은 그대로 둔다.
// 경로·user@host·프로그램 이름·터미널 id 같은 제목은 건너뛴다. 이름 없는 탭의 기본은 프로그램 이름(없으면 "Terminal").
export function tabLabel(tab, ps) {
  const program = tabProgram(tab, ps);
  const agent = ps.find((p) => p.tab === tab.id && p.program?.agent);
  const lead = agent ?? ps.find((p) => p.tab === tab.id && p.focused);
  const base = tab.named ? tab.name : program?.name ?? "Terminal";
  const live = clean(lead?.title);
  // clean()은 경로 앞의 ~ 나 /를 지우므로, 경로 판별은 상태 기호만 뺀 제목으로 한다.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead?.terminal && live !== lead?.program?.name && live.toLowerCase() !== lead?.program?.key && !path && !live.includes("@");
  const follows = !tab.named || (Boolean(agent) && tab.name === agent.program.name);
  return follows && telling ? live : base;
}

// 프로그램 배경(#rrggbb) 위에서 더 잘 읽히는 글자색: 검정 또는 흰색.
export function inkOn(hex) {
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

// 두 색(#rrggbb)을 섞는다. weight 0은 background, 1은 foreground.
export function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map((i) => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

// macOS 신호등 버튼 때문에 탭 바 왼쪽에 둘 여백(px).
// root: layout(), w: window(), zoom: settings().zoom.
// Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
export function lightsPadding(root, w, zoom) {
  const sidebar = find(root, "sidebar");
  return w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
    ? Math.max(10, (root.traffic_lights[0] + 64) / zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
    : 10;
}

// 옆 패널 버튼이 켜져 있는가: 패널이 보이고 그 스택의 활성 자식이 id.
export const panelIsOn = (panel, body, id) => Boolean(panel && !panel.hidden && body?.active === id);

// --- 탭 목록 가로 스크롤 (herdr의 스크롤 영역은 오프셋을 지정할 수 없어 직접 계산한다) ---
// 단위는 레이아웃 px(on_size_change 값은 zoom으로 나눈 뒤 넘긴다).

// 휠 한 번에 가로로 움직일 거리: 더 크게 움직인 축을 쓴다. 세로 휠도 가로 스크롤이 된다.
export const wheelAmount = (delta) => (Math.abs(delta?.x ?? 0) > Math.abs(delta?.y ?? 0) ? delta.x : delta?.y ?? 0);

// 스크롤 위치를 0..(content - viewport)로 자른다.
export const clampScroll = (x, content, viewport) => Math.max(0, Math.min(x, Math.max(0, content - viewport)));

// 탭 폭 목록과 간격으로 각 탭의 [left, right]와 전체 폭을 구한다.
export function tabSpans(widths, gap) {
  const spans = [];
  let x = 0;
  widths.forEach((w, i) => {
    if (i) x += gap;
    spans.push([x, x + w]);
    x += w;
  });
  return { spans, content: x };
}

// span([left, right])이 보이도록 하는 최소 이동 위치. 이미 보이면 그대로, 화면보다 넓으면 왼쪽 끝을 맞춘다.
export function revealScroll(x, span, viewport) {
  if (!span || viewport <= 0) return x;
  const [left, right] = span;
  if (left < x) return left;
  if (right > x + viewport) return Math.min(left, right - viewport);
  return x;
}

// 스크롤바 thumb의 위치와 폭. 넘치지 않으면 null.
export function thumbRect(x, content, viewport, min = 24) {
  if (viewport <= 0 || content <= viewport + 0.5) return null;
  const width = Math.max(min, (viewport * viewport) / content);
  return { left: (viewport - width) * (clampScroll(x, content, viewport) / (content - viewport)), width };
}

// thumb를 dx만큼 끌었을 때의 스크롤 위치. start: 끌기 시작한 스크롤 위치.
export const dragScroll = (start, dx, content, viewport, thumbWidth) =>
  clampScroll(start + (dx * (content - viewport)) / Math.max(1, viewport - thumbWidth), content, viewport);
