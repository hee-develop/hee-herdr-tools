import { View, div } from "gpui-kit";
import { exec, run, focused, terminals, terminalRows, openOverlay, closeOverlay, props, shared, setShared, settings, notify, checking } from "herdr";
import { renderPopup, POPUP_SIZE } from "./popup.js";
import {
  CLIP_BACKUP_SCRIPT, CLIP_WRITE_SCRIPT, REQUEST_KEY, SETTLE_MS, TICK_MS,
  isTargetTerminal, isRangeSelection, selectionKey, extractSelectionText, rowChunks, buildQuote, popupPosition,
} from "./logic.js";

// props { popup: true }로 열린 인스턴스는 "이 내용으로 질문하기" 팝업이고(popup.js),
// 그 외는 레이아웃에 보이지 않게 놓여 마우스 놓는 순간을 지켜보는 감시 인스턴스다.
export default class AskSelection extends View {
  init(_props, cx) {
    if (props()?.popup) {
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    this.popupId = null;
    this.popupKey = null;   // 지금 팝업이 가리키는 선택
    this.lastKey = null;    // 마지막으로 팝업을 띄웠거나 닫은 선택: 같은 선택에 다시 띄우지 않는다
    this.reqNonce = null;
    this.busy = false;
    if (checking()) return;
    // 숨은 블록은 선택이 바뀌어도 다시 그려지지 않으므로, 요청 처리와 팝업 닫기는 타이머로 확인한다.
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
  }

  // 지금 포커스된 터미널이 Claude Code·agy이고 범위 선택이 있으면 그 정보를 돌려준다.
  target() {
    const f = focused();
    if (!f?.terminal || !isRangeSelection(f.selection)) return null;
    const term = terminals().find((t) => t.address === f.terminal);
    if (!term || !isTargetTerminal(term)) return null;
    return { terminal: f.terminal, selection: f.selection };
  }

  readText(terminal, selection) {
    const rows = [];
    for (const { from, count } of rowChunks(selection)) {
      const got = terminalRows(terminal, from, count);
      if (!got) return null;
      rows.push(...got.rows);
    }
    return extractSelectionText(selection, rows);
  }

  dismiss() {
    if (this.popupId) { try { closeOverlay(this.popupId); } catch (_e) { /* 이미 닫힘 */ } }
    this.popupId = null;
    this.popupKey = null;
  }

  onMouseUp(e, cx) {
    // 더블클릭(단어)·트리플클릭(줄) 선택에는 띄우지 않는다.
    if ((e.click_count ?? 1) >= 2) return;
    const pos = e.position;
    cx.spawn(async (cx) => {
      await cx.sleep(SETTLE_MS);
      const t = this.target();
      if (!t) return;
      const key = selectionKey(t.terminal, t.selection);
      if (key === this.lastKey) return;
      const raw = this.readText(t.terminal, t.selection);
      const quote = raw == null ? null : buildQuote(raw);
      if (!quote) return;
      this.dismiss();
      this.lastKey = key;
      this.popupKey = key;
      const zoom = settings().zoom ?? 1;
      const at = popupPosition(pos, null, POPUP_SIZE, zoom);
      this.popupId = openOverlay({ mod: "ask-selection", kind: "popup", at, width: POPUP_SIZE.width, height: POPUP_SIZE.height, props: { popup: true, terminal: t.terminal, quote } });
    });
  }

  // 인용문을 클립보드 -> 붙여넣기로 입력창에 넣는다. Enter는 누르지 않고, 끝나면 이전 클립보드를 되돌린다.
  paste(req, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      let backup = null;
      try {
        backup = (await exec("/bin/sh", ["-c", CLIP_BACKUP_SCRIPT], { timeout: 4000 })).stdout;
        await exec("/bin/sh", ["-c", CLIP_WRITE_SCRIPT, "ask-selection", req.quote], { timeout: 4000 });
        run("terminal.clear_selection", { terminal: req.terminal });
        run("pane.focus", { terminal: req.terminal });
        await cx.sleep(120);
        run("terminal.paste");
        // 붙여넣기가 클립보드를 읽을 시간을 준 뒤 되돌린다.
        await cx.sleep(500);
      } catch (err) {
        notify({ title: "질문 붙여넣기 실패", body: String(err?.message ?? err), level: "error" });
      } finally {
        // 이미지 등 텍스트가 아닌 클립보드는 pbpaste가 빈 값을 주므로, 빈 값으로 덮어쓰지 않는다.
        if (backup) {
          try { await exec("/bin/sh", ["-c", CLIP_WRITE_SCRIPT, "ask-selection", backup], { timeout: 4000 }); } catch (_e) { /* 복원 실패는 무시 */ }
        }
        this.busy = false;
      }
    });
  }

  // 팝업의 요청을 처리하고, 팝업이 가리키던 선택이 풀렸거나 바뀌었으면(다른 터미널로 이동 포함) 팝업을 닫는다.
  tick(cx) {
    const req = shared(REQUEST_KEY);
    if (req && req.nonce !== this.reqNonce) {
      this.reqNonce = req.nonce;
      setShared(REQUEST_KEY, null);
      this.paste(req, cx);
    }
    if (this.popupId) {
      const f = focused();
      if (selectionKey(f?.terminal, f?.selection) !== this.popupKey) this.dismiss();
    }
  }

  render(_cx) {
    if (props()?.popup) return renderPopup(this.handle);
    return div().id("ask-selection-watch").size_full()
      .on_window_mouse_up("left", (e, cx) => this.onMouseUp(e, cx));
  }
}
