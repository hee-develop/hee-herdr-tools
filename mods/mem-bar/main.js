import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, exec, settings, readTextFile, home, openOverlay, shared, setShared, props } from "herdr";
import { renderMenu } from "./menu.js";
import { parseRate, fmtLeft, parseMem, isHot, clampRatio, gaugeWidth, fmtPct, memLabel, memTooltip } from "./logic.js";

// macOS memory, computed like Activity Monitor's "Memory Used":
// app memory (internal - purgeable) + wired + compressed.
const MEM_SCRIPT = "sysctl -n hw.memsize vm.pagesize vm.page_pageable_internal_count kern.memorystatus_vm_pressure_level; vm_stat";
// Orange family: the "RAM" label turns warning/critical orange when pressure rises (details in the hover tooltip).
const ORANGE = { fill: "#f97316", track: "#f9731633", warning: "#f97316", critical: "#c2410c" };
const GAUGE_W = 38;

// Claude Code usage limits, cached by ~/.claude/statusline-command.sh on each status line render.
const RATE_FILE = "/.claude/state/rate-limits.json";
// Blue family, so usage reads as a separate group from the orange RAM gauge.
// pill: translucent (about 30% alpha) so a normal usage reads quietly; hot (90%+) stays solid red.
const BLUE = { pill: "#60a5fa4d", hot: "#ef4444" };
// Usage percent is a pill: the group color as background; theme text on it (white on the red hot state).
const PILL_HOT_TEXT = "#ffffff";

// props { menu: true }로 열린 인스턴스는 사용량 영역의 우클릭 팝업이고(menu.js), 그 외는 바다.
export default class MemBar extends View {
  init(_props, cx) {
    if (props()?.menu) {
      this.handle = cx.focus_handle();
      this.handle.focus();
      // 열려 있는 동안 1초마다 다시 그려 "갱신 N초 전"이 올라가게 한다.
      this.tick = cx.timer.every(1000, (cx) => cx.notify());
      return;
    }
    this.mem = null;
    this.rate = null;
    this.refreshNonce = null;
    this.refresh(cx);
    cx.timer.every(5000, (cx) => this.refresh(cx));
  }

  // 팝업이 닫힐 때 1초 타이머(Task)를 취소한다.
  async close(_cx) { this.tick?.cancel(); }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", MEM_SCRIPT], { timeout: 4000 });
        this.mem = parseMem(r.stdout);
      } catch (_e) {
        this.mem = null;
      }
      try {
        this.rate = parseRate(await readTextFile(home() + RATE_FILE), Date.now() / 1000);
      } catch (_e) {
        this.rate = null;
      }
      cx.notify();
    });
  }

  render(cx) {
    if (props()?.menu) return renderMenu(this.handle);
    // A "새로고침" click in the menu popup (this mod with props { menu: true }) arrives through shared state.
    const req = shared("mem-bar.refresh");
    if (req && req.nonce !== this.refreshNonce) { this.refreshNonce = req.nonce; setShared("mem-bar.refresh", null); this.refresh(cx); }
    const t = theme();
    const m = this.mem;
    let bar = h_flex().size_full().px(14).gap(10).items_center().justify_end().bg(t.chrome).font_family(settings().font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.muted);
    // Left to right: Claude, RAM, with a divider between groups that are shown.
    const groups = [];
    if (this.rate) groups.push(this.rateGroup(this.rate, t));
    if (m) groups.push(this.memGroup(m, t));
    groups.forEach((g, i) => {
      if (i > 0) bar = bar.child(div().w(1).h(14).mx(4).bg(t.border));
      bar = bar.child(g);
    });
    return bar;
  }

  // One usage window: label, percent on a colored pill, time left. pal: { pill, hot }.
  usageItem(label, w, t, pal) {
    const pct = w?.pct;
    const row = h_flex().gap(6).items_center().child(div().text_color(t.dim).child(label));
    if (pct == null) return row.child(div().child("--"));
    const hot = isHot(pct);
    const pill = row.child(div().px(5).rounded(3).bg(hot ? pal.hot : pal.pill).text_color(hot ? PILL_HOT_TEXT : t.foreground).child(fmtPct(pct)));
    const left = fmtLeft(w.left);
    return left ? pill.child(div().text_color(t.dim).child(left)) : pill;
  }

  rateGroup(r, t) {
    const item = (label, w) => this.usageItem(label, w, t, BLUE);
    // Left to right: 주간, 5시간. Wider gap between windows than inside one, so each remaining time reads as its own window's.
    // Right-click on the usage group opens the refresh menu; stop_propagation because the bar block is a window_drag.
    return h_flex().id("rate-usage").gap(10).items_center()
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "mem-bar", kind: "popup", at: "pointer", width: 220, height: 60, props: { menu: true, updatedAt: this.rate?.updatedAt ?? null, account: this.rate?.account ?? null } });
      })
      .child(div().text_color(t.foreground).child("Claude"))
      .child(item("주간", r.d7)).child(div().text_color(t.dim).child("·")).child(item("5시간", r.h5));
  }

  memGroup(m, t) {
    const ratio = clampRatio(m.used / m.total);
    // "RAM" label first, then the gauge, then the amount. Hover shows the breakdown and memory pressure.
    return h_flex().id("ram").gap(10).items_center().tooltip(memTooltip(m))
      .child(div().text_color(ORANGE[m.pressure] ?? t.dim).child("RAM"))
      .child(div().w(GAUGE_W).h(6).rounded(3).bg(ORANGE.track)
        .child(div().h_full().w(gaugeWidth(GAUGE_W, ratio)).rounded(3).bg(ORANGE.fill).transition("width", 400)))
      .child(div().child(memLabel(m)));
  }
}
