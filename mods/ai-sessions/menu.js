// 필터 드롭다운 팝업 화면: mod가 자기 자신을 props { menu: true }로 열어 그린다.
// 항목을 눌러도 메뉴는 열린 채로 shared("ai-sessions.filters")만 바꾼다(shared 변경은 모든 copy를 다시 그린다).
// 여기서는 스캔이나 타이머를 쓰지 않는다. Esc로 닫는다.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, setShared, shared, theme } from "herdr";
import { FILTERS_KEY, FILTER_ITEMS, MENU, normalizeFilters, toggleFilter } from "./logic.js";

// 주의: 메서드 이름 close는 herdr의 정리 훅이라 메뉴 닫기에 쓰지 않는다.
export function dismissMenu() { closeOverlay(props().overlay); }

// handle: 메뉴 인스턴스의 focus handle(Esc를 받는다).
export function renderMenu(handle) {
  const t = theme();
  const on = normalizeFilters(shared(FILTERS_KEY));
  const onKey = (e, cx) => {
    if (e.key !== "escape") return;
    dismissMenu();
    cx.stop_propagation();
  };
  const row = (id, label, checked, enabled, onClick) => h_flex().id(id).h(MENU.item).px(8).gap(8).items_center().rounded(6)
    .text_color(enabled ? t.foreground : t.dim)
    .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => onClick()))
    .child(h_flex().w(14).flex_none().items_center().justify_center().when(checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).text_color(t.accent))))
    .child(div().flex_1().child(label));
  const divider = (id) => div().id(id).h(MENU.divider).flex().items_center().child(div().w_full().h(1).bg(t.border));
  return v_flex().id("ai-sessions-menu").track_focus(handle).on_key_down(onKey)
    .p(MENU.pad).rounded(8).bg(t.popover).text_size(12)
    // 그룹이 바뀌는 곳(실행 중·실행 중이 아님 그룹 뒤)과 "필터 모두 끄기" 앞에 구분선을 긋는다.
    .children(FILTER_ITEMS.flatMap((f, i) => [
      ...(i > 0 && FILTER_ITEMS[i - 1].group !== f.group ? [divider(`d-${f.key}`)] : []),
      row(`f-${f.key}`, f.label, on.includes(f.key), true, () => setShared(FILTERS_KEY, toggleFilter(on, f.key))),
    ]))
    .child(divider("d-clear"))
    .child(row("f-clear", "필터 모두 끄기", false, on.length > 0, () => setShared(FILTERS_KEY, [])));
}
