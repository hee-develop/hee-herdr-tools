// Modified from Herdr's bundled `changes` mod (Apache License 2.0); see NOTICE.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import {
  countLines, diffRows, parseNumstat, parseChanges, pruneSelection, selectionAfterClick, menuTarget, requestItems, discardArgs, discardNote,
  displayColumns, rowHeight, gutterChars, gutterWidth, diffMinWidth, scanDelays, scanReusable, refreshDue, hasTracked,
} from "./logic.js";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, openOverlay, shared, setShared, props, window } from "herdr";
import { renderMenu } from "./menu.js";

// Same key as the shipped Files and Changes mods: they share one VM, so one git scan serves all panels.
// The host tasks belong to separate copies: a scan is waited on from our own task, so another copy's close cannot cancel our follow-up work.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

// The shared `git status` of a repo, reused while fresh. Null when this copy is superseded (current() false)
// or the window is inactive (unless allowInactive).
async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scanReusable(scan, Date.now(), after, urgent);
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now();
          Object.assign(next, scanDelays(finished, finished - next.started));
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const resetSelection = (view) => { view.selected = new Set(); view.anchor = null; };

// An instance opened with props { mode: "menu" | "confirm" } is the Discard popup or dialog (menu.js); without props it is the panel.
export default class Changes extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    if (props()?.mode) { this.handle.focus(); return; }
    this.files = []; this.rows = []; this.longest = 0; this.gutterChars = 4; this.message = "";
    // Multi-select: paths (not indexes), so a refresh can't shift the selection onto other files.
    this.selected = new Set(); this.anchor = null;
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, (cx) => this.refreshIfDue(cx));
  }

  // Reads again when due: after a watch event, when the window regains focus, or on the poll.
  // An inactive window never reads; it catches up on refocus.
  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    if (refreshDue(context, Date.now())) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = []; this.open = null;
      resetSelection(this);
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context, now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; resetSelection(this); this.setLines([]); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        // Only untracked files: no HEAD lookup and no numstat needed.
        const tracked = hasTracked(status.stdout);
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) if (result.code !== 0) throw new Error(result.stderr);
        const { files, limited } = parseChanges(status.stdout, parseNumstat(results.map((r) => r.stdout)));
        if (!this.current(context)) return;
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = limited; this.error = null;
        this.pruneSelection();
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = gutterChars(this.rows);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  pruneSelection() {
    ({ selected: this.selected, anchor: this.anchor } = pruneSelection(this.files, this.selected, this.anchor));
  }

  // Plain click: select only this row and toggle its diff (as before).
  // Cmd+click: toggle this row. Shift+click: range from the anchor (cmd+shift adds to the selection).
  // Cmd/shift clicks leave the open diff alone.
  click(path, m, cx) {
    const r = selectionAfterClick(this.files, this.selected, this.anchor, path, m);
    this.selected = r.selected; this.anchor = r.anchor;
    if (r.pick) { this.pick(path, cx); return; }
    cx.notify();
  }

  // Right-click: a row inside the selection acts on the whole selection; any other row becomes the selection.
  menu(file, cx) {
    const r = menuTarget(this.files, this.selected, this.anchor, file);
    this.selected = r.selected; this.anchor = r.anchor;
    if (r.changed) cx.notify();
    openOverlay({ mod: "hee-file-changes", kind: "popup", width: 160, height: 60, props: { mode: "menu", items: r.items } });
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  // Discard one file. Every command is scoped to `file.path` (after `--`, literal pathspec).
  async discardFile(file, root, on) {
    const git = (args) => exec("git", ["--literal-pathspecs", ...args], { cwd: root, on });
    const inHead = file.fresh || !this.hasHead ? false : (await git(["cat-file", "-e", `HEAD:${file.path}`])).code === 0;
    const args = discardArgs(file, this.hasHead, inHead);
    const r = await git(args);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
  }

  // Discard what a confirmed request lists: { items: [{path, status, fresh}] } (or the old single { path, ... }).
  // Best effort: conflicts and failures are skipped and reported; the rest still run, one at a time.
  // Each file's state is looked up again here, not taken from the dialog.
  discard(req, cx) {
    const items = requestItems(req);
    if (!items.length) return;
    if (!this.root || this.context?.key !== key()) return;
    if (this.busy || this.loading) { this.note = "Discard skipped: the panel was busy, try again"; cx.notify(); return; }
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      const done = [], failed = [], seen = new Set();
      try {
        for (const item of items) {
          if (typeof item?.path !== "string" || seen.has(item.path)) continue;
          seen.add(item.path);
          const file = this.files.find((f) => f.path === item.path);
          if (!file) continue;
          if (file.status === "U") { failed.push({ path: file.path, reason: "file has merge conflicts; resolve them first" }); continue; }
          try { await this.discardFile(file, root, on); done.push(file.path); }
          catch (e) { failed.push({ path: file.path, reason: String(e?.message ?? e).trim().split("\n")[0] }); }
        }
      } finally {
        if (this.current(context)) {
          for (const p of done) this.selected.delete(p);
          this.note = discardNote(failed, items.length);
        }
        this.busy = false; this.refresh(cx, true); cx.notify();
      }
    });
    cx.notify();
  }

  gutter(size) { return gutterWidth(this.gutterChars, size); }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    if (props()?.mode) return renderMenu(this.handle);
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    // A confirmed Discard arrives from the menu's confirmation dialog (this mod with props { mode }) through shared state.
    const req = shared("git-changes.discard");
    if (req && req.nonce !== this.discardNonce) { this.discardNonce = req.nonce; setShared("git-changes.discard", null); this.discard(req, cx); }
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    // props.bare (a layout embedding the panel): no border, rounded corners or background; 32px header without a line.
    const bare = props()?.bare === true;
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .when(!bare, (el) => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .when(this.selected.size > 1, (e) => e.child(div().px(5).py(1).rounded(4).border_1().border_color(t.accent).text_size(10).text_color(t.accent).child(`${this.selected.size} selected`)))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(this.files.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop();
        return h_flex().id(`change-${f.path}`).relative().h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.selected.has(f.path), (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((e, cx) => this.click(f.path, e.modifiers, cx)).on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu(f, cx); })
          // The row whose diff is open gets an accent bar, so it stays distinct from the selection.
          .when(this.open === f.path, (e) => e.child(div().absolute().left(1).top(6).bottom(6).w(2).rounded(1).bg(t.accent)))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(diffMinWidth(this.longest, this.gutterChars, size)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit")));
  }
}
