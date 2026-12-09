import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, exec, settings, readTextFile, home, openOverlay, shared, setShared, props } from "herdr";
import { renderMenu } from "./menu.js";
import { parseRate, parseAgyUsage, agyUnavailable, AGY_MISSING, fmtLeft, parseMem, isHot, clampRatio, gaugeWidth, fmtPct, memLabel, memTooltip, pressureLabel } from "./logic.js";

// macOS memory, computed like Activity Monitor's "Memory Used":
// app memory (internal - purgeable) + wired + compressed.
const MEM_SCRIPT = "sysctl -n hw.memsize vm.pagesize vm.page_pageable_internal_count kern.memorystatus_vm_pressure_level; vm_stat";
// Orange family: light → deep as pressure rises (pressure dot and text; the "RAM" label also turns warning/critical orange).
const ORANGE = { fill: "#f97316", track: "#f9731633", normal: "#fdba74", warning: "#f97316", critical: "#c2410c" };
const GAUGE_W = 38;
// Gauges and the pressure dot sit about 1px below the digits' visual center when box-centered,
// so a 2px bottom margin lifts them by 1px (items_center centers the margin box).
const LIFT = 2;

// Claude Code usage limits, cached by ~/.claude/statusline-command.sh on each status line render.
const RATE_FILE = "/.claude/state/rate-limits.json";
// Blue family, so usage reads as a separate group from the orange RAM gauge.
const BLUE = { fill: "#60a5fa", track: "#60a5fa33", hot: "#ef4444" };
const RATE_GAUGE_W = 48;

// Antigravity quota from `agy usage --json` (a network call, ~4s), so polled less often than the 5s refresh.
// PATH includes ~/.local/bin because herdr's exec environment may not have the login shell PATH.
// stderr is merged so a "Please sign in" error reaches agyUnavailable().
const AGY_SCRIPT = `PATH="$HOME/.local/bin:$PATH"; command -v agy >/dev/null || { echo ${AGY_MISSING}; exit 0; }; agy usage --json 2>&1 </dev/null`;
const AGY_EVERY_MS = 60000;
// Violet family: Antigravity reads as its own group, apart from blue Claude and orange RAM.
const VIOLET = { fill: "#a78bfa", track: "#a78bfa33", hot: "#ef4444" };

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
    this.agy = null;
    this.agyAt = null;
    this.agyBusy = false;
    this.refreshNonce = null;
    this.refresh(cx);
    this.refreshAgy(cx);
    cx.timer.every(5000, (cx) => this.refresh(cx));
    cx.timer.every(AGY_EVERY_MS, (cx) => this.refreshAgy(cx));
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

  refreshAgy(cx) {
    if (this.agyBusy) return;
    this.agyBusy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", AGY_SCRIPT], { timeout: 20000 });
        // Not installed or not signed in: hide the group at once instead of keeping the last value.
        if (agyUnavailable(r.stdout)) { this.agy = null; this.agyAt = null; }
        else {
          this.agy = parseAgyUsage(r.stdout, Date.now() / 1000);
          this.agyAt = this.agy ? Date.now() / 1000 : null;
        }
      } catch (_e) {
        // Keep the last good value on a transient failure; drop it only once it is stale (over 10 min).
        if (this.agyAt && Date.now() / 1000 - this.agyAt > 600) { this.agy = null; this.agyAt = null; }
      } finally {
        this.agyBusy = false;
      }
      cx.notify();
    });
  }

  render(cx) {
    if (props()?.menu) return renderMenu(this.handle);
    // A "새로고침" click in the menu popup (this mod with props { menu: true }) arrives through shared state.
    const req = shared("mem-bar.refresh");
    if (req && req.nonce !== this.refreshNonce) { this.refreshNonce = req.nonce; setShared("mem-bar.refresh", null); this.refresh(cx); this.refreshAgy(cx); }
    const t = theme();
    const m = this.mem;
    let bar = h_flex().size_full().px(14).gap(10).items_center().justify_end().bg(t.chrome).font_family(settings().font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.muted);
    // Left to right: Antigravity, Claude, RAM, with a divider between groups that are shown.
    const groups = [];
    if (this.agy) groups.push(this.agyGroup(this.agy, t));
    if (this.rate) groups.push(this.rateGroup(this.rate, t));
    if (m) groups.push(this.memGroup(m, t));
    groups.forEach((g, i) => {
      if (i > 0) bar = bar.child(div().w(1).h(14).mx(4).bg(t.border));
      bar = bar.child(g);
    });
    return bar;
  }

  // One usage window: label, gauge, percent, time left. pal: { fill, track, hot }.
  usageItem(label, w, t, pal) {
    const pct = w?.pct;
    // gap(6) between gauge, percent and time keeps both sides of the percent equal; label gets mr(4) → 10px (about one character) before the gauge.
    const row = h_flex().gap(6).items_center().child(div().mr(4).text_color(t.dim).child(label));
    if (pct == null) return row.child(div().child("--"));
    const ratio = clampRatio(pct / 100);
    const hot = isHot(pct);
    const gauge = row
      .child(div().w(RATE_GAUGE_W).h(6).mb(LIFT).rounded(3).bg(pal.track)
        .child(div().h_full().w(gaugeWidth(RATE_GAUGE_W, ratio)).rounded(3).bg(hot ? pal.hot : pal.fill).transition("width", 400)))
      .child(div().text_color(hot ? pal.hot : t.muted).child(fmtPct(pct)));
    const left = fmtLeft(w.left);
    return left ? gauge.child(div().text_color(t.dim).child(left)) : gauge;
  }

  rateGroup(r, t) {
    const item = (label, w) => this.usageItem(label, w, t, BLUE);
    // Only the weekly window is shown (the 5-hour window is parsed but left off the bar).
    // Right-click on the usage group opens the refresh menu; stop_propagation because the bar block is a window_drag.
    return h_flex().id("rate-usage").gap(10).items_center()
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "mem-bar", kind: "popup", at: "pointer", width: 220, height: 60, props: { menu: true, updatedAt: this.rate?.updatedAt ?? null, account: this.rate?.account ?? null } });
      })
      .child(div().text_color(t.foreground).child("Claude"))
      .child(item("주간", r.d7));
  }

  // Antigravity groups (Gemini, Claude/GPT), each with its 주간 window. Right-click refreshes like the Claude group.
  agyGroup(groups, t) {
    const item = (label, w) => this.usageItem(label, w, t, VIOLET);
    let g = h_flex().id("agy-usage").gap(10).items_center()
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "mem-bar", kind: "popup", at: "pointer", width: 220, height: 60, props: { menu: true, updatedAt: this.agyAt, account: "Antigravity" } });
      });
    groups.forEach((x) => {
      // "AG" prefix on each group name so Antigravity's Claude/GPT reads apart from Claude Code's own usage.
      g = g.child(div().text_color(t.foreground).child(`AG ${x.label}`))
        .child(item("주간", x.d7));
    });
    return g;
  }

  memGroup(m, t) {
    const ratio = clampRatio(m.used / m.total);
    const dot = ORANGE[m.pressure] ?? t.dim;
    // "RAM" label, gauge, amount, then the pressure dot and text. Hover shows the breakdown.
    return h_flex().id("ram").gap(10).items_center().tooltip(memTooltip(m))
      .child(div().text_color(m.pressure === "normal" ? t.dim : dot).child("RAM"))
      .child(div().w(GAUGE_W).h(6).mb(LIFT).rounded(3).bg(ORANGE.track)
        .child(div().h_full().w(gaugeWidth(GAUGE_W, ratio)).rounded(3).bg(ORANGE.fill).transition("width", 400)))
      .child(div().child(memLabel(m)))
      .child(h_flex().gap(6).items_center()
        .child(div().size(6).mb(LIFT).rounded(3).bg(dot))
        .child(div().text_color(m.pressure === "normal" ? t.muted : dot).child(pressureLabel(m.pressure))));
  }
}
