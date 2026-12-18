// "이 내용으로 질문하기" 팝업 화면. props { popup: true, terminal, quote }.
// 여기서는 아무것도 실행하지 않는다: 누르면 shared 요청을 쓰고, 감시 인스턴스가 붙여넣는다.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props, closeOverlay, setShared, theme } from "herdr";
import { REQUEST_KEY } from "./logic.js";

export const POPUP_SIZE = { width: 168, height: 36 };

function dismissPopup() { closeOverlay(props().overlay); }

function ask() {
  const p = props();
  dismissPopup();
  setShared(REQUEST_KEY, { nonce: Date.now() + Math.random(), terminal: p.terminal, quote: p.quote });
}

// handle: 팝업 인스턴스의 focus handle(Esc를 받는다).
export function renderPopup(handle) {
  const t = theme();
  const onKey = (e, cx) => {
    if (e.key === "escape") dismissPopup();
    else if (e.key === "enter") ask();
    else return;
    cx.stop_propagation();
  };
  return h_flex().id("ask-selection-popup").track_focus(handle).on_key_down(onKey).size_full().p(4).bg(t.popover).rounded(8)
    .child(h_flex().id("ask").size_full().px(10).items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
      .text_color(t.foreground).hover((s) => s.bg(t.hover))
      .on_click(() => ask())
      .child(div().child("이 내용으로 질문하기")));
}
