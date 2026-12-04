// Modified from Herdr's bundled `tabs` mod (Apache License 2.0); see NOTICE.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { find, tabProgram, tabLabel, tabText, lightsPadding, panelIsOn, wheelAmount, clampScroll, tabSpans, revealScroll, thumbRect, dragScroll } from "./logic.js";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";

const GAP = 3; // 탭 사이 간격
const THUMB = 3; // 스크롤바 두께: 기본 스크롤바(6px로 가정)의 절반

export default class Tabs extends View {
  init() {
    this.pressed = null;
    // 탭 목록 가로 스크롤 상태(레이아웃 px). widths: 탭 id → 폭, viewport: 탭 영역 폭.
    this.x = 0; this.widths = {}; this.viewport = 0;
    this.follow = true; this.hover = false; this.drag = null;
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    // 활성 탭이 바뀌면(space 전환 포함) 스크롤 밖에 있을 때만 그 탭이 보이게 옮긴다.
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      this.follow = true;
    }
    for (const id in this.widths) if (!shown.some(c => c.id === id)) delete this.widths[id];
    const { spans, content } = tabSpans(shown.map(c => this.widths[c.id] ?? 0), GAP);
    // 폭을 다 잰 뒤에 따라간다. 아직이면 on_size_change가 다시 그리게 한다.
    if (this.follow && this.viewport > 0 && shown.every(c => c.id in this.widths)) {
      if (active >= 0) this.x = revealScroll(this.x, spans[active], this.viewport);
      this.follow = false;
    }
    this.x = clampScroll(this.x, content, this.viewport);
    const thumb = thumbRect(this.x, content, this.viewport);
    const zoom = () => settings().zoom || 1;
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const ps = panes();
      const program = tabProgram(c, ps);
      const name = tabLabel(c, ps);
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // 탭 폭을 잰다. 활성 탭이나 그 앞 탭의 폭이 바뀌면 활성 탭이 밀려날 수 있으니 다시 따라간다.
        .on_size_change((size, cx) => {
          const width = size.width / zoom();
          if (Math.abs((this.widths[c.id] ?? -1) - width) < 0.5) return;
          this.widths[c.id] = width;
          if (i <= active) this.follow = true;
          cx.notify();
        })
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          // 탭에서 누르지 않은 놓기(스크롤바 끌기를 탭 위에서 끝낸 경우 등)는 무시한다.
          if (from === null) return;
          if (from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(tabText(c, name)))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), w = window();
    const lightsPad = lightsPadding(root, w, settings().zoom);
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "graph"];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panelIsOn(panel, body, id);
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPad).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      // 휠은 탭을 바꾸지 않고 탭 목록만 가로로 스크롤한다(세로 휠도 가로로).
      .child(div().id("tab-scroll").flex_1().min_w(0).h_full().relative().overflow_hidden()
        // 창·사이드바 폭이 바뀌어 탭 영역이 좁아지면 활성 탭을 다시 보이게 한다.
        .on_size_change((size, cx) => {
          const width = size.width / zoom();
          if (Math.abs(this.viewport - width) < 0.5) return;
          this.viewport = width; this.follow = true;
          cx.notify();
        })
        .on_hover((hovered, cx) => { this.hover = hovered; cx.notify(); })
        .on_scroll_wheel((e, cx) => {
          const next = clampScroll(this.x - wheelAmount(e.delta), content, this.viewport);
          if (next === this.x) return;
          this.x = next;
          cx.notify();
        })
        // 스크롤바 끌기: 영역을 벗어나도 따라가고, 버튼을 놓으면 끝낸다.
        .on_window_mouse_move((e, cx) => {
          if (!this.drag || !thumb) return;
          if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
          this.x = dragScroll(this.drag.x, e.position.x / zoom() - this.drag.at, content, this.viewport, thumb.width);
          cx.notify();
        })
        .on_window_mouse_up("left", (_e, cx) => { if (this.drag) { this.drag = null; cx.notify(); } })
        .child(h_flex().absolute().top(0).left(-this.x).h_full().items_center().gap(GAP).children(shown.map(item)))
        // 넘칠 때만, 탭 영역 위에 있거나 끄는 중에 얇은 스크롤바를 그린다.
        .when(thumb && (this.hover || this.drag), el => el.child(div().id("tab-thumb").absolute().bottom(1).left(thumb.left).w(thumb.width).h(THUMB).rounded(THUMB / 2)
          .bg(t.dim).opacity(this.drag ? 0.9 : 0.6)
          .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.drag = { at: e.position.x / zoom(), x: this.x }; cx.notify(); }))))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(panelButton("graph", "Git", "mods/git-graph-branch/icons/graph.svg"))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs-graph/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-graph/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-graph/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
