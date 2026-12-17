// 필터 드롭다운 팝업 화면: mod가 자기 자신을 props { menu: true }로 열어 그린다.
// 위에서부터 서비스(아이콘 버튼), 활성화 상태(세그먼트), 세션 활성화 기간(세그먼트), 기타(체크 항목), 필터 초기화.
// 항목을 눌러도 메뉴는 열린 채로 shared("ai-sessions.filters")만 바꾼다(shared 변경은 모든 copy를 다시 그린다).
// 여기서는 스캔이나 타이머를 쓰지 않는다. Esc로 닫는다. 모든 줄은 MENU의 명시적 높이를 가져 menuHeight()와 그리는 높이가 같다.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, notify, setShared, shared, theme } from "herdr";
import { FILTERS_KEY, DEFAULT_FILTERS, MENU, ROW_MENU, TOOLS, STATUS_OPTIONS, PERIOD_OPTIONS, normalizeFilters, activeFilterCount, toggleTool, setFilter } from "./logic.js";
import { toolIcon } from "./tool-icon.js";

// 주의: 메서드 이름 close는 herdr의 정리 훅이라 메뉴 닫기에 쓰지 않는다.
export function dismissMenu() { closeOverlay(props().overlay); }

// handle: 메뉴 인스턴스의 focus handle(Esc를 받는다).
export function renderMenu(handle) {
  const t = theme();
  const f = normalizeFilters(shared(FILTERS_KEY));
  const save = (next) => setShared(FILTERS_KEY, next);
  const onKey = (e, cx) => {
    if (e.key !== "escape") return;
    dismissMenu();
    cx.stop_propagation();
  };
  const title = (text) => div().h(MENU.title).flex_none().px(4).flex().items_center().text_size(11).text_color(t.dim).child(text);
  const divider = (id) => div().id(id).h(MENU.divider).flex_none().flex().items_center().child(div().w_full().h(1).bg(t.border));

  // 서비스: 아이콘만 가로로 나란히. 켜면 배경이 진해진다.
  const toolButton = (tool) => {
    const on = f.tools.includes(tool.key);
    return h_flex().id(`tool-${tool.key}`).size(MENU.icons).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(on ? t.selected : t.hover))
      .tooltip(tool.label).accessibility_label(tool.label)
      .on_click(() => save(toggleTool(f, tool.key)))
      .child(toolIcon(tool.key, 16));
  };
  const toolRow = h_flex().h(MENU.icons).flex_none().gap(4).items_center().children(TOOLS.map(toolButton));

  // 세그먼트 토글: 바깥 칸(seg, 회색 바탕)이 안쪽 버튼(seg - 4)을 2px 여백으로 감싼다. 하나만 선택되고, 선택된 칸은 메뉴 바탕색으로 떠 보인다.
  const segment = (prefix, options, current, onPick) => h_flex().h(MENU.seg).flex_none().p(2).gap(2).items_center().rounded(7).bg(t.hover)
    .children(options.map((o) => {
      const on = o.key === current;
      return h_flex().id(`${prefix}-${o.key}`).h(MENU.seg - 4).flex_1().items_center().justify_center().rounded(5).cursor_pointer()
        .text_size(12).text_color(on ? t.foreground : t.dim)
        .when(on, (el) => el.bg(t.popover).font_medium()).hover((s) => s.bg(on ? t.popover : t.selected).text_color(t.foreground))
        .accessibility_label(o.label)
        .on_click(() => onPick(o.key))
        .child(o.label);
    }));

  // icon: 체크 칸 자리에 늘 보이는 아이콘(필터 초기화의 x). 없으면 checked일 때만 체크 표시.
  const item = (id, label, checked, enabled, onClick, icon) => h_flex().id(id).h(MENU.item).flex_none().px(8).gap(8).items_center().rounded(6).text_size(12)
    .text_color(enabled ? t.foreground : t.dim)
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => onClick()))
    .child(h_flex().w(14).flex_none().items_center().justify_center()
      .when(Boolean(icon), (el) => el.child(svg(icon).size(12).text_color(enabled ? t.foreground : t.dim)))
      .when(!icon && checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).text_color(t.accent))))
    .child(div().flex_1().child(label));

  return v_flex().id("ai-sessions-menu").track_focus(handle).on_key_down(onKey)
    .p(MENU.pad).rounded(8).bg(t.popover).text_size(12)
    .child(title("서비스")).child(toolRow)
    .child(divider("d-status")).child(title("활성화 상태"))
    .child(segment("status", STATUS_OPTIONS, f.status, (key) => save(setFilter(f, { status: key }))))
    .child(divider("d-period")).child(title("세션 활성화 기간"))
    .child(segment("period", PERIOD_OPTIONS, f.period, (key) => save(setFilter(f, { period: key }))))
    .child(divider("d-other")).child(title("기타"))
    .child(item("f-currentSpace", "현재 space 폴더 세션만 표시", f.currentSpace, true, () => save(setFilter(f, { currentSpace: !f.currentSpace }))))
    .child(divider("d-clear"))
    .child(item("f-clear", "필터 초기화", false, activeFilterCount(f) > 0, () => save({ ...DEFAULT_FILTERS, tools: [] }), "mods/workspace-chrome/x.svg"));
}

// 세션 행 우클릭 팝업: props { rowMenu: { id } }로 열린다. 지금은 세션 ID 복사 하나뿐이다.
export function renderRowMenu(handle) {
  const t = theme();
  const { id } = props().rowMenu;
  const copyId = (cx) => {
    cx.write_to_clipboard(id);
    dismissMenu();
    notify({ title: "세션 ID를 복사했습니다", body: id, level: "success", timeout: 2000 });
  };
  const onKey = (e, cx) => {
    if (e.key === "escape") dismissMenu();
    else if (e.key === "enter") copyId(cx);
    else return;
    cx.stop_propagation();
  };
  return v_flex().id("ai-sessions-row-menu").track_focus(handle).on_key_down(onKey)
    .p(ROW_MENU.pad).rounded(8).bg(t.popover).text_size(12)
    .child(h_flex().id("row-copy-id").h(ROW_MENU.item).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => copyId(cx))
      .child(div().flex_1().child("세션 ID 복사")));
}
