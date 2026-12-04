// Modified from Herdr's bundled `agents` mod (Apache License 2.0); see NOTICE.
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { sidebarNarrow, leadPanes, kidStatus, duration, trackChanges, parseChanged, parsePins, buildTree, nestedAddresses, countByTab, urgencyMap, sortByPriority, topStatus, computeLabels, machineOf, rowName, groupAgents, pendingPinsAfter, agentCounts, needsLabel, parseHelperChoices, helpersForced, helpersFolded, pruneHelperChoices, idleOpenFrom, isIdleSection, rowTooltip, railTooltip } from "./logic.js";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, layoutOptions, checking } from "herdr";
import { toggleSidebar } from "./sidebar.js";

// The sidebar's rail goes by its width (see logic.js sidebarNarrow).
const narrow = () => sidebarNarrow(layout());

const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    // A load check (checking()) only looks: no timers, no writes to localStorage.
    this.persist = !checking();
    // Group headers fold for the session; helpers and the Idle section are remembered.
    this.folded = new Set();
    this.idleOpen = idleOpenFrom(localStorage.getItem("idle.open"));
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = parseChanged(localStorage.getItem("changed"));
    this.pendingPins = parsePins(localStorage.getItem("pins"));
    if (this.persist && !this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    if (!this.persist) return;
    cx.timer.every(30000, (cx) => { if (window()?.visible !== false) cx.notify(); });
  }

  // Read fresh each time: several copies of this mod share the store, and none may write over another's click.
  helperChoices() {
    return parseHelperChoices(localStorage.getItem("helpers.folded"));
  }

  setHelpersFolded(address, folded) {
    if (!this.persist) return;
    localStorage.setItem("helpers.folded", JSON.stringify({ ...this.helperChoices(), [address]: folded }));
  }

  // Stamps agents whose state changed (logic.js trackChanges).
  track(list, now) {
    const r = trackChanges(this.changed, list, now);
    this.changed = r.changed;
    if (!r.dirty || !this.persist) return;
    // A fold outlives its agent only as long as the agent's age record does.
    const pruned = pruneHelperChoices(this.helperChoices(), new Set(list.map((a) => a.address)), this.changed);
    if (pruned.dirty) localStorage.setItem("helpers.folded", JSON.stringify(pruned.choices));
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    if (!this.persist) return;
    const { pending, toPin } = pendingPinsAfter(this.pendingPins, all, this.migratingPins);
    for (const address of toPin) {
      this.migratingPins.add(address);
      run("terminal.pin", { terminal: address, pinned: true });
    }
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    return buildTree(all, addr, lead);
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  // "Agents 12 · 2 need you": the count is every agent; the need-you count only where no "Needs you" section says it.
  agentsTitle(t, { count, needs }) {
    return h_flex().gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim).child("Agents")
      .when(count > 0, (el) => el.child(div().text_color(t.dim).opacity(0.8).child(String(count))))
      .when(needs > 0, (el) => el.child(div().text_color(t.blocked).child(needsLabel(needs))));
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    const counts = agentCounts(list, sort.id === "grouped");
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = collapsed ? new Set() : nestedAddresses(list, all);
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = countByTab(list);
    const byPriority = sort.id === "priority";
    const urgency = urgencyMap(list, all, this.listed);
    if (byPriority) list = sortByPriority(list, urgency, (a) => this.since(a));
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    // Helpers: the person's saved choice, else the layout's `helpers` option; one that needs you keeps them open.
    const choices = this.helperChoices();
    const helpersOption = layoutOptions().helpers;
    const helperState = (a, subs) => {
      const forced = helpersForced(subs, this.listed);
      return { forced, folded: helpersFolded({ choice: choices[a.address], option: helpersOption, forced }) };
    };

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const state = helperState(a, subs);
      const r = row(a, i, subs, state);
      if (state.folded) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs, { folded, forced }) => {
      const top = topStatus(subs.map((s) => kidStatus(s.t, this.listed)));
      const open = !folded;
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        // While a helper needs you it can't be folded: the chevron stays, without a button.
        .when(!forced, (el) => el
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(folded ? "Show helpers" : "Hide helpers")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.setHelpersFolded(a.address, !folded);
            cx.notify();
          }))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const { labels, detail } = computeLabels(list, tabs, leads, tabCounts);
    const label = (a) => labels.get(a.address);

    const row = (a, i, subs = [], state = { folded: false, forced: false }) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = machineOf(a.address);
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .tooltip(railTooltip(a))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(h_flex().flex_1().min_w(0).justify_end().child(icon(a.program, 15, t.foreground) ?? div().whitespace_nowrap().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      // 순서 반전: 세션 제목(more)이 앞, space 이름이 뒤 ("detail · space").
      const spaceName = a.space_name || label(a);
      const name = rowName({ full, more, spaceName, label: label(a), programName: a.program?.name });
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .when(Boolean(rowTooltip(a, more, machine)), (el) => el.tooltip(rowTooltip(a, more, machine)))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0 && !state.forced, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.setHelpersFolded(a.address, !state.folded);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          // 세션 이름이 남는 너비를 쓰고, space 이름은 행의 40%까지만 차지한다.
          .child(div().min_w(0).flex_shrink_1().truncate().text_color(idle ? t.muted : t.foreground).child(name))
          // space 이름은 앞쪽을 줄인다(…app-mirror-1). 구분점은 잘리지 않게 따로 둔다.
          .when(full && Boolean(more), el => el.child(h_flex().flex_none().max_w("40%").min_w(0).gap(4).items_center().text_color(t.dim)
            .child(div().flex_none().child("\u00b7"))
            .child(div().min_w(0).truncate().text_ellipsis_start().child(spaceName)))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs, state)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = groupAgents(pinned, rest, urgency, byPriority);

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      // The Idle section (priority view) starts folded and is remembered; it always shows its chevron.
      const idleSection = isIdleSection(g.id, byPriority);
      const open = idleSection ? this.idleOpen : !this.folded.has(g.id);
      const top = topStatus(g.members.map((a) => a.status));
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          if (idleSection) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(g.id);
          else this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
        .when(!open || idleSection, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(this.agentsTitle(t, counts))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "hee-agent-list", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
