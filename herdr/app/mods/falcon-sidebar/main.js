import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  home, exec, checking, run, openOverlay, theme, shared, setShared,
  spaces, panes, focused, terminals, notify,
} from "herdr";

const STATUS_STYLE = {
  working: { label: "KERJA", bg: "#161226", fg: "#c4b5fd", dot: "#a78bfa" },
  needs_decision: { label: "PUTUSAN", bg: "#d7ff00", fg: "#000000", dot: "#d7ff00" },
  blocked: { label: "IZIN", bg: "#facc15", fg: "#000000", dot: "#facc15" },
  idle: { label: "SELESAI", bg: "#1c3323", fg: "#4ade80", dot: "#4ade80" },
  queued: { label: "ANTRE", bg: "#162a30", fg: "#38e8ff", dot: "#38e8ff" },
  done: { label: "SELESAI", bg: "#1c3323", fg: "#4ade80", dot: "#4ade80" },
  offline: { label: "MATI", bg: "#3b1520", fg: "#fb7185", dot: "#fb7185" },
};

function badge(label, bg, fg) {
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(3)
    .bg(bg)
    .text_color(fg)
    .text_size(9)
    .font_bold()
    .child(label);
}

function shortPrRef(prRef) {
  if (!prRef) return "";
  const idx = prRef.indexOf("#");
  return idx >= 0 ? prRef.slice(idx) : prRef;
}

export default class FalconSidebar extends View {
  init(_props, cx) {
    this.data = null;
    this.lastActiveTab = null;
    this.bootChecked = false;
    if (checking()) return;
    this.refresh(cx);
    this.ensureCoordinatorReady(cx);
    cx.timer.every(2500, (cx) => this.refresh(cx));
  }

  async ensureCoordinatorReady(cx) {
    if (this.bootChecked) return;
    this.bootChecked = true;
    try {
      const res = await exec("python3", [
        "-I", `${home()}/falcon/scripts/ensure_coordinator.py`, "--if-missing",
      ], { timeout: 30000 });
      if (res.code === 0 && res.stdout) {
        const out = JSON.parse(res.stdout);
        const resumed = Array.isArray(out.workers_resumed) ? out.workers_resumed.length : 0;
        if (out.action === "spawned") {
          notify({
            title: "Falcon siap standby",
            body: resumed > 0
              ? `Koordinator + ${resumed} worker otomatis dilanjutkan`
              : `Koordinator (${out.engine || "agy"}) otomatis dijalankan`,
            level: "success",
            timeout: 3000,
          });
          await this.refresh(cx);
        } else if (resumed > 0) {
          notify({
            title: `${resumed} worker otomatis dilanjutkan`,
            body: out.workers_resumed.map((x) => x.worker).join(", "),
            level: "success",
            timeout: 3000,
          });
          await this.refresh(cx);
        }
      }
    } catch {}
  }

  async refresh(cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (res.code === 0 && res.stdout) {
        const parsed = JSON.parse(res.stdout);
        this.data = parsed;
        setShared("falcon.data", parsed);
        this.syncPanelWithActiveTab(parsed);
        cx.notify();
      }
    } catch {}
  }

  syncPanelWithActiveTab(data) {
    const foc = focused();
    const activeTab = foc?.tab ?? null;
    if (!activeTab || activeTab === this.lastActiveTab) return;
    this.lastActiveTab = activeTab;
    const workers = data?.workers ?? [];
    const matched = workers.find((w) => w.worker?.herdr_tab === activeTab || w.live_terminal === foc?.terminal);
    if (matched) {
      setShared("falcon.selectedWorker", matched.name);
      run("layout.select", { stack: "panel-body", child: "falcon-worker" });
      run("layout.show", { id: "panel" });
    } else {
      setShared("falcon.selectedWorker", null);
      run("layout.select", { stack: "panel-body", child: "falcon-board" });
      run("layout.show", { id: "panel" });
    }
  }

  focusCoordinator() {
    const f = spaces();
    const coord = this.data?.coordinator ?? { name: "falcon", terminal: "" };
    setShared("falcon.selectedWorker", null);
    if (coord.terminal) {
      const terms = terminals();
      const hit = terms.find((x) => x.address === coord.terminal);
      if (hit) {
        run("agent.focus", { terminal: hit.address });
        run("layout.select", { stack: "panel-body", child: "falcon-board" });
        run("layout.show", { id: "panel" });
        return;
      }
    }
    const p = panes().find((x) => (x.name ?? "").toLowerCase() === coord.name.toLowerCase());
    if (p?.pane) {
      run("pane.focus", { pane: p.pane });
    } else if (f.length > 0 && f[0].tabs?.length > 0) {
      run("tab.select", { id: f[0].tabs[0].id });
    }
    run("layout.select", { stack: "panel-body", child: "falcon-board" });
    run("layout.show", { id: "panel" });
  }

  openWorker(w) {
    setShared("falcon.selectedWorker", w.name);
    run("layout.select", { stack: "panel-body", child: "falcon-worker" });
    run("layout.show", { id: "panel" });
    const tabId = w.worker?.herdr_tab;
    const term = w.live_terminal || w.worker?.terminal;
    if (tabId) {
      run("tab.select", { id: tabId });
    } else if (term) {
      run("agent.focus", { terminal: term });
    }
  }

  async unblockWorker(w, cx) {
    const p = w.permission_prompt;
    if (p?.kind === "command") {
      this.openWorker(w);
      notify({ title: `Tinjau izin w-${w.name}`, body: p.command || "Pilih opsi di panel Worker kanan", level: "info", timeout: 2800 });
      return;
    }
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "unblock", w.name]);
      const out = res.code === 0 ? JSON.parse(res.stdout) : {};
      if (out.unblocked) {
        notify({ title: `Workspace w-${w.name} diizinkan`, level: "success", timeout: 2200 });
      } else if (out.needs_review) {
        this.openWorker(w);
        notify({ title: `w-${w.name}: baca perintahnya`, body: "Pilih opsi di panel Worker kanan", level: "info", timeout: 3600 });
      }
    } catch {}
    await this.refresh(cx);
  }

  render() {
    const t = theme();
    const data = shared("falcon.data") ?? this.data;
    const counts = data?.counts ?? {};
    const workers = data?.workers ?? [];
    const coord = data?.coordinator ?? { name: "falcon", engine: "agy", live_status: "idle" };
    const foc = focused();
    const activeTabId = foc?.tab;
    const activeWorker = workers.find((w) => w.worker?.herdr_tab === activeTabId || w.live_terminal === foc?.terminal);
    if (!checking() && activeTabId && activeTabId !== this.lastActiveTab) {
      this.syncPanelWithActiveTab(data);
    }
    const coordActive = !activeWorker;

    const izinCount = counts.izin_live ?? 0;
    const putusanCount = counts.workers_decision ?? 0;

    const header = h_flex()
      .h(38)
      .px(12)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(div().flex_1().text_size(10).font_bold().text_color(t.dim).child("EXPLORER"))
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(
            div()
              .text_size(10)
              .font_bold()
              .text_color(izinCount > 0 ? "#facc15" : t.dim)
              .child(`IZIN ${izinCount}`)
          )
          .child(div().text_size(10).text_color(t.dim).child("·"))
          .child(
            div()
              .text_size(10)
              .font_bold()
              .text_color(putusanCount > 0 ? "#d7ff00" : t.dim)
              .child(`PUTUSAN ${putusanCount}`)
          )
      );

    const groupHead = h_flex()
      .px(12)
      .pt(9)
      .pb(5)
      .items_center()
      .child(div().flex_1().text_size(11.5).font_bold().text_color("#d7ff00").child(`▾ ${coord.name}`))
      .child(div().text_size(10).text_color(t.dim).child(`${workers.length + 1}`));

    const liveCoordTerm = terminals().find((x) =>
      x.address === coord.terminal ||
      (x.labels?.["falcon.role"] ?? "") === "coordinator"
    );
    const coordStatus = liveCoordTerm?.status ?? coord.live_status ?? "idle";
    const coordStatusLabel =
      coordStatus === "working" ? "KERJA" :
      coordStatus === "blocked" ? "IZIN" :
      coordStatus === "done" ? "SELESAI" : "IDLE";

    const coordCard = v_flex()
      .id("fs-coord")
      .mx(8)
      .mb(5)
      .p(9)
      .gap(3)
      .rounded(5)
      .border_1()
      .border_color(coordStatus === "working" ? "#a78bfa" : coordActive ? "#d7ff00" : t.border)
      .bg(coordStatus === "working" ? "#0c0a14" : coordActive ? "#0f1107" : t.surface)
      .cursor_pointer()
      .hover((s) => s.bg("#14160b"))
      .on_click(() => this.focusCoordinator())
      .child(
        h_flex()
          .items_center()
          .gap(5)
          .child(div().flex_1().text_size(12).font_bold().text_color(t.foreground).child(coord.name))
          .when(coordActive, (e) => e.child(badge("DIBUKA", "#d7ff00", "#000000")))
          .child(div().text_size(9.5).text_color(t.dim).child(coord.age_label && coord.age_label !== "-" ? coord.age_label : ""))
          .child(div().size(6).rounded_full().bg(coordStatus === "working" ? "#a78bfa" : coordStatus === "blocked" ? "#facc15" : "#4ade80"))
      )
      .child(
        div()
          .text_size(10.5)
          .text_color(t.muted)
          .child(`${coord.engine === "opencode" ? "OpenCode" : "Antigravity CLI"} · ~/falcon`)
      )
      .child(
        h_flex()
          .gap(4)
          .pt(1)
          .items_center()
          .child(
            badge(
              coordStatusLabel,
              coordStatus === "working" ? "#161226" : coordStatus === "blocked" ? "#facc15" : "#141511",
              coordStatus === "working" ? "#c4b5fd" : coordStatus === "blocked" ? "#000000" : "#b4b6aa"
            )
          )
          .when(Number(coord.cost_usd ?? 0) > 0, (e) =>
            e.child(div().text_size(9.5).text_color("#f472b6").child(`≈$${Number(coord.cost_usd).toFixed(2)}`))
          )
      );

    const workerCards = workers.map((w) => {
      const uiSt = w.ui_status ?? w.status ?? "working";
      const sty = STATUS_STYLE[uiSt] ?? STATUS_STYLE.working;
      const isOpened = activeWorker?.name === w.name;
      const isUrgentCard = uiSt === "needs_decision" || uiSt === "blocked";
      const phaseLabel = w.phase === "ship" ? "RILIS" : "BIKIN";
      const prShort = shortPrRef(w.pr_ref);

      return v_flex()
        .id(`fs-w-${w.name}`)
        .mx(8)
        .mb(5)
        .p(9)
        .gap(3)
        .rounded(5)
        .border_1()
        .border_color(uiSt === "blocked" ? "#facc15" : uiSt === "needs_decision" ? "#d7ff00" : isOpened ? "#d7ff00" : t.border)
        .bg(isOpened ? "#0f1107" : isUrgentCard ? "#0d0e06" : t.surface)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => this.openWorker(w))
        .child(
          h_flex()
            .items_center()
            .gap(5)
            .child(div().flex_1().truncate().text_size(12).font_bold().text_color(t.foreground).child(w.name))
            .when(isOpened, (e) => e.child(badge("DIBUKA", "#d7ff00", "#000000")))
            .child(div().text_size(9.5).text_color(t.dim).child(w.age_label ?? ""))
            .child(div().size(6).rounded_full().bg(sty.dot))
        )
        .child(div().truncate().text_size(10.5).text_color(t.muted).child(w.summary || `Worker ${w.name}`))
        .child(
          h_flex()
            .gap(4)
            .pt(1)
            .items_center()
            .child(badge(phaseLabel, w.phase === "ship" ? "#3b1d24" : "#130f20", w.phase === "ship" ? "#fda4af" : "#c4b5fd"))
            .child(badge(sty.label, sty.bg, sty.fg))
            .child(badge(w.engine === "opencode" ? "OC" : "AGY", "#121310", w.engine === "opencode" ? "#38e8ff" : "#b4b6aa"))
            .when(Boolean(prShort), (e) => e.child(div().text_size(9.5).text_color("#7c7e73").child(prShort)))
        )
        .when(uiSt === "blocked", (el) => {
          const pp = w.permission_prompt;
          const isCmd = pp?.kind === "command";
          return el.child(
            h_flex()
              .pt(3)
              .gap(5)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .truncate()
                  .text_size(9.5)
                  .font_semibold()
                  .text_color("#facc15")
                  .child(isCmd ? `! ${pp.command || "Izin perintah"}` : "! Menunggu izin di tab worker")
              )
              .child(
                div()
                  .id(`fs-unblock-${w.name}`)
                  .px(6)
                  .py(2)
                  .rounded(3)
                  .bg("#facc15")
                  .text_color("#000000")
                  .text_size(9)
                  .font_bold()
                  .cursor_pointer()
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .on_click((e, cx) => { cx.stop_propagation(); this.unblockWorker(w, cx); })
                  .child(isCmd ? "TINJAU" : "IZINKAN")
              )
          );
        })
        .when(uiSt !== "blocked" && Boolean(w.next), (el) =>
          el.child(div().pt(1).truncate().text_size(9.8).text_color(uiSt === "needs_decision" ? "#d7ff00" : t.dim).child(`→ ${w.next}`))
        );
    });

    const emptyWorkers = v_flex()
      .mx(8)
      .mt(6)
      .p(10)
      .gap(6)
      .rounded(5)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .child(div().text_size(11).text_color(t.muted).child("Belum ada worker aktif."))
      .child(
        div()
          .id("fs-spawn-empty")
          .px(8)
          .py(5)
          .rounded(4)
          .bg("#d7ff00")
          .text_color("#000000")
          .text_size(11)
          .font_bold()
          .cursor_pointer()
          .hover((s) => s.opacity(0.9))
          .on_click(() => openOverlay({ mod: "falcon-spawn", kind: "dialog", width: 540, height: 540, frame: "none" }))
          .child("+ Jalankan Worker")
      );

    const footer = h_flex()
      .h(32)
      .px(12)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(div().flex_1().text_size(10.5).text_color(t.dim).child("This computer ▾"))
      .child(
        div()
          .id("fs-settings")
          .px(6)
          .py(2)
          .rounded(4)
          .text_size(10.5)
          .font_semibold()
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("app.settings"))
          .child("Setelan")
      );

    return v_flex()
      .size_full()
      .bg(t.chrome)
      .border_r(1)
      .border_color(t.border)
      .child(header)
      .child(
        v_flex()
          .id("fs-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .child(groupHead)
          .child(coordCard)
          .children(workerCards.length > 0 ? workerCards : [emptyWorkers])
      )
      .child(footer);
  }
}
