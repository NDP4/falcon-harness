import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  run, openOverlay, theme, shared, focused, panes, terminals, layout, window as appWindow,
} from "herdr";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const ch of node?.children ?? []) {
    const f = findNode(ch, id);
    if (f) return f;
  }
  return null;
}

function miniPill(text, bg, fg) {
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(3)
    .bg(bg)
    .text_color(fg)
    .text_size(9)
    .font_bold()
    .child(text);
}

export default class FalconTopbar extends View {
  navBtn(id, label, active, action, badgeText, badgeBg, badgeFg) {
    const t = theme();
    return h_flex()
      .id(id)
      .h(27)
      .px(8)
      .gap(4)
      .flex_none()
      .items_center()
      .rounded(4)
      .border_1()
      .border_color(active ? "#d7ff00" : "#00000000")
      .bg(active ? "#141708" : "#00000000")
      .text_color(active ? "#d7ff00" : t.muted)
      .text_size(11.3)
      .font_medium()
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(label)
      .when(Boolean(badgeText), (el) =>
        el.child(
          div()
            .px(5)
            .py(1)
            .rounded(99)
            .bg(badgeBg ?? "#d7ff00")
            .text_color(badgeFg ?? "#000000")
            .text_size(9)
            .font_bold()
            .child(String(badgeText))
        )
      );
  }

  activeSidePanel() {
    const tree = layout();
    const panel = findNode(tree, "panel");
    if (!panel || panel.hidden) return null;
    return findNode(tree, "panel-body")?.active ?? null;
  }

  toggleSidePanel(child) {
    const cur = this.activeSidePanel();
    if (cur === child && (child === "files" || child === "changes")) {
      const fallback = shared("falcon.selectedWorker") ? "falcon-worker" : "falcon-board";
      run("layout.select", { stack: "panel-body", child: fallback });
      run("layout.show", { id: "panel" });
      return;
    }
    run("layout.select", { stack: "panel-body", child });
    run("layout.show", { id: "panel" });
  }

  render() {
    const t = theme();
    const data = shared("falcon.data");
    const counts = data?.counts ?? {};
    const workers = data?.workers ?? [];
    const coord = data?.coordinator ?? { name: "falcon", engine: "agy" };
    const foc = focused();
    const pane = panes().find((p) => p.pane === foc?.pane);
    const term = terminals().find((x) => x.address === foc?.terminal);

    const activeWorker = workers.find((w) => w.worker?.herdr_tab === foc?.tab || w.live_terminal === foc?.terminal);
    const curSide = this.activeSidePanel();
    const win = appWindow();

    let leftStrip;
    if (activeWorker) {
      const uiSt = activeWorker.ui_status ?? "working";
      const stLabel =
        uiSt === "blocked" ? "IZIN" :
        uiSt === "needs_decision" ? "PUTUSAN" :
        uiSt === "working" ? "KERJA" :
        uiSt === "idle" ? "IDLE" : uiSt.toUpperCase();
      leftStrip = h_flex()
        .flex_1()
        .min_w(0)
        .gap(6)
        .items_center()
        .child(div().size(7).flex_none().rounded_full().bg(uiSt === "blocked" ? "#facc15" : "#d7ff00"))
        .child(div().flex_none().text_size(12).font_bold().text_color(t.foreground).child(`w-${activeWorker.name}`))
        .child(
          div()
            .id("ft-plus-inline")
            .px(5)
            .py(1)
            .rounded(3)
            .text_size(12)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click(() => openOverlay({ mod: "falcon-spawn", kind: "dialog", width: 540, height: 540, frame: "none" }))
            .child("+")
        )
        .child(div().truncate().text_size(11).text_color(t.muted).child(activeWorker.summary ?? ""))
        .child(miniPill(activeWorker.phase === "ship" ? "RILIS" : "BIKIN", "#130f20", "#c4b5fd"))
        .child(
          miniPill(
            stLabel,
            uiSt === "blocked" ? "#facc15" : uiSt === "working" ? "#161226" : "#141511",
            uiSt === "blocked" ? "#000000" : uiSt === "working" ? "#c4b5fd" : "#b4b6aa"
          )
        )
        .when(Boolean(activeWorker.next), (el) =>
          el.child(div().truncate().text_size(10.5).text_color(t.dim).child(`${activeWorker.age_label ?? ""} → ${activeWorker.next}`))
        );
    } else {
      const liveSt = term?.status ?? coord.live_status ?? "idle";
      const cwd = pane?.cwd ? pane.cwd.replace(/^\/home\/[^/]+/, "~") : "~/falcon";
      leftStrip = h_flex()
        .flex_1()
        .min_w(0)
        .gap(6)
        .items_center()
        .child(div().size(7).flex_none().rounded_full().bg("#d7ff00"))
        .child(div().flex_none().text_size(12).font_bold().text_color(t.foreground).child(coord.name))
        .child(
          div()
            .id("ft-plus-inline")
            .px(5)
            .py(1)
            .rounded(3)
            .text_size(12)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click(() => openOverlay({ mod: "falcon-spawn", kind: "dialog", width: 540, height: 540, frame: "none" }))
            .child("+")
        )
        .child(div().truncate().text_size(11).text_color(t.muted).child(`${coord.engine === "opencode" ? "OpenCode" : "Antigravity CLI"} · ${cwd}`))
        .child(
          miniPill(
            liveSt === "working" ? "KERJA" : liveSt === "blocked" ? "IZIN" : "IDLE",
            liveSt === "working" ? "#161226" : liveSt === "blocked" ? "#facc15" : "#141511",
            liveSt === "working" ? "#c4b5fd" : liveSt === "blocked" ? "#000000" : "#b4b6aa"
          )
        );
    }

    const kanbanBadge =
      (counts.izin_live ?? 0) + (counts.workers_decision ?? 0) > 0
        ? (counts.izin_live ?? 0) + (counts.workers_decision ?? 0)
        : (counts.workers_open ?? 0) > 0 ? counts.workers_open : "";

    return h_flex()
      .size_full()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .px(10)
      .gap(8)
      .items_center()
      .child(leftStrip)
      .child(
        h_flex()
          .gap(2)
          .flex_none()
          .items_center()
          .child(
            this.navBtn(
              "ft-inbox",
              "Inbox",
              (counts.inbox_open ?? 0) > 0,
              () => openOverlay({ mod: "falcon-inbox", kind: "dialog", width: 0.94, height: 0.9, frame: "none" }),
              (counts.inbox_open ?? 0) > 0 ? counts.inbox_open : "",
              "#d7ff00",
              "#000000"
            )
          )
          .child(
            this.navBtn(
              "ft-pr",
              "PR",
              (counts.prs_review ?? 0) > 0,
              () => openOverlay({ mod: "falcon-pr", kind: "dialog", width: 0.94, height: 0.9, frame: "none" }),
              (counts.prs_review ?? 0) > 0 ? counts.prs_review : (counts.prs_open ?? 0) > 0 ? counts.prs_open : "",
              (counts.prs_review ?? 0) > 0 ? "#d7ff00" : "#38e8ff",
              "#000000"
            )
          )
          .child(
            this.navBtn(
              "ft-issue",
              "Issue",
              false,
              () => openOverlay({ mod: "falcon-issue", kind: "dialog", width: 0.94, height: 0.9, frame: "none" }),
              (counts.issues_total ?? 0) > 0 ? counts.issues_total : "",
              "#fb923c",
              "#000000"
            )
          )
          .child(
            this.navBtn(
              "ft-kanban",
              "Kanban",
              (counts.workers_decision ?? 0) + (counts.izin_live ?? 0) > 0,
              () => openOverlay({ mod: "falcon-kanban", kind: "dialog", width: 0.95, height: 0.9, frame: "none" }),
              kanbanBadge,
              (counts.workers_decision ?? 0) + (counts.izin_live ?? 0) > 0 ? "#d7ff00" : "#a78bfa",
              "#000000"
            )
          )
          .child(
            this.navBtn(
              "ft-stats",
              "Ringkasan",
              false,
              () => openOverlay({ mod: "falcon-stats", kind: "dialog", width: 0.95, height: 0.92, frame: "none" })
            )
          )
          .child(div().w(1).h(15).mx(2).bg(t.border))
          .child(this.navBtn("ft-files", "Files", curSide === "files", () => this.toggleSidePanel("files")))
          .child(this.navBtn("ft-changes", "Changes", curSide === "changes", () => this.toggleSidePanel("changes")))
          .child(
            this.navBtn(
              "ft-worker-panel",
              curSide === "falcon-worker" ? "Board" : "Worker",
              curSide === "falcon-worker",
              () => this.toggleSidePanel(curSide === "falcon-worker" ? "falcon-board" : "falcon-worker")
            )
          )
          .child(div().w(1).h(15).mx(2).bg(t.border))
          .child(
            h_flex()
              .id("ft-spawn")
              .h(26)
              .px(9)
              .items_center()
              .rounded(4)
              .bg("#d7ff00")
              .text_color("#000000")
              .text_size(11)
              .font_bold()
              .cursor_pointer()
              .hover((s) => s.opacity(0.9))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click(() => openOverlay({ mod: "falcon-spawn", kind: "dialog", width: 540, height: 540, frame: "none" }))
              .child("+ Worker")
          )
      )
      .when(Boolean(win?.buttons), (el) =>
        el.child(
          h_flex()
            .pl(6)
            .gap(3)
            .items_center()
            .child(
              div()
                .id("ft-min")
                .size(22)
                .flex()
                .items_center()
                .justify_center()
                .rounded(4)
                .text_color(t.dim)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click(() => run("window.minimize"))
                .child("–")
            )
            .child(
              div()
                .id("ft-max")
                .size(22)
                .flex()
                .items_center()
                .justify_center()
                .rounded(4)
                .text_color(t.dim)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click(() => run("window.maximize"))
                .child("□")
            )
            .child(
              div()
                .id("ft-cls")
                .size(22)
                .flex()
                .items_center()
                .justify_center()
                .rounded(4)
                .text_color(t.dim)
                .cursor_pointer()
                .hover((s) => s.bg("#7f1d1d").text_color("#fecaca"))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click(() => run("window.close"))
                .child("×")
            )
        )
      );
  }
}
