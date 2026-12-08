import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, exec, settings, home, openOverlay, shared, setShared, props, checking } from "herdr";
import { renderMenu } from "./menu.js";
import { STATE_REL, STATUS_SCRIPT, START_SCRIPT, STOP_SCRIPT, caffeinateArgs, parseStatus, statusLabel, restartSeconds, menuHeight, DISPLAY_SLEEP_NOW } from "./logic.js";

const PREF = "keep-awake.allowDisplaySleep";
const REQUEST = "keep-awake.request";
// 켜진 컵의 커피색: 밝은 테마와 어두운 테마 양쪽에서 읽히는 중간 밝기의 갈색.
const COFFEE = "#a47148";

// props { menu: true }로 열린 인스턴스는 우클릭 팝업이고(menu.js), 그 외는 바 오른쪽 끝의 토글 버튼이다.
export default class KeepAwake extends View {
  init(_props, cx) {
    if (props()?.menu) {
      this.handle = cx.focus_handle();
      this.handle.focus();
      // 열려 있는 동안 1초마다 다시 그려 머리말의 남은 시간이 줄어들게 한다.
      this.tick = cx.timer.every(1000, (cx) => cx.notify());
      return;
    }
    this.state = null;
    this.busy = false;
    this.reqNonce = null;
    // herdr-app check는 init을 실제로 실행하므로 외부 프로세스를 띄우지 않는다.
    if (checking()) return;
    this.refresh(cx);
    // 두 창(별개 Herdr 프로세스)이 상태 파일로 동기화되도록 5초마다 다시 읽는다.
    cx.timer.every(5000, (cx) => this.refresh(cx));
  }

  // 팝업이 닫힐 때 1초 타이머(Task)를 취소한다.
  async close(_cx) { this.tick?.cancel(); }

  get stateFile() { return home() + STATE_REL; }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", STATUS_SCRIPT, "keep-awake", this.stateFile], { timeout: 4000 });
        this.state = parseStatus(r.stdout, Date.now() / 1000);
      } catch (_e) {
        this.state = null;
      }
      cx.notify();
    });
  }

  // script를 실행한 뒤 상태를 다시 읽는다. 실패해도 던지지 않고 다시 읽기만 한다.
  run(cx, script, extra = []) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        await exec("/bin/sh", ["-c", script, "keep-awake", this.stateFile, ...extra], { timeout: 4000 });
      } catch (_e) { /* 아래 refresh가 실제 상태를 반영한다 */ }
      this.busy = false;
      this.refresh(cx);
    });
  }

  start(seconds, allowDisplaySleep, cx) {
    this.run(cx, START_SCRIPT, [String(seconds), allowDisplaySleep ? "1" : "0", ...caffeinateArgs({ seconds, allowDisplaySleep })]);
  }

  stop(cx) { this.run(cx, STOP_SCRIPT); }

  openMenu(pref) {
    const s = this.state;
    openOverlay({ mod: "keep-awake", kind: "popup", at: "pointer", width: 200, height: menuHeight(!!s), props: { menu: true, active: !!s, until: s?.until ?? null, allowDisplaySleep: pref } });
  }

  // 메뉴 팝업(props { menu: true }인 이 mod)의 선택은 shared 요청으로 들어온다.
  handleRequest(req, pref, cx) {
    if (req.action === "start") this.start(req.seconds, pref, cx);
    else if (req.action === "stop") this.stop(cx);
    else if (req.action === "display") {
      setShared(PREF, !!req.allow);
      if (this.state) this.start(restartSeconds(this.state), !!req.allow, cx);
    } else if (req.action === "displayOff") {
      // 팝업이 닫힌 뒤 바 인스턴스에서 실행한다. 실패해도 바 상태와는 무관하므로 무시한다.
      cx.spawn(async () => { try { await exec(...DISPLAY_SLEEP_NOW, { timeout: 4000 }); } catch (_e) { /* 무시 */ } });
    }
  }

  render(cx) {
    if (props()?.menu) return renderMenu(this.handle);
    const pref = shared(PREF) === true;
    const req = shared(REQUEST);
    if (req && req.nonce !== this.reqNonce) { this.reqNonce = req.nonce; setShared(REQUEST, null); this.handleRequest(req, pref, cx); }
    const t = theme();
    const s = this.state;
    const label = statusLabel(s);
    return h_flex().size_full().pr(14).gap(0).items_center().justify_end().bg(t.chrome).font_family(settings().font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.muted)
      .child(div().w(1).h(14).mr(8).bg(t.border))
      .child(h_flex().id("keep-awake-button").h(18).px(6).items_center().rounded(4).cursor_pointer().hover((e) => e.bg(t.hover))
        .tooltip(label).accessibility_label(label)
        // 바 블록이 window_drag 영역이라 눌러도 창 드래그가 시작되지 않게 한다.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { if (this.state) this.stop(cx); else this.start(0, pref, cx); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu(pref); })
        .child(svg(s ? "mods/keep-awake/cup-on.svg" : "mods/keep-awake/cup.svg").size(14).text_color(s ? COFFEE : t.dim)));
  }
}
