import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, exec, checking, run, openOverlay, props, closeOverlay, shared, setShared, notify } from "herdr";

export default class FalconKanban extends View {
  init(_props, cx) {
    this.selected = props()?.worker ?? null;
    this.msg = "";
    this.sending = false;
    this.input = InputState.new({ placeholder: "Tulis ke Falcon soal sesi ini... (Enter kirim)" });
    this.input.on("change", (_e, cx) => { this.msg = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.sendNote(cx));
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!checking()) {
      this.reload(cx);
      cx.timer.every(3000, (cx) => this.reload(cx));
    }
  }

  async reload(cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (res.code === 0 && res.stdout) {
        setShared("falcon.data", JSON.parse(res.stdout));
        cx.notify();
      }
    } catch {}
  }

  async copyText(label, val) {
    if (!val) return;
    try {
      await exec("sh", ["-c", `printf '%s' "$1" | wl-copy 2>/dev/null || printf '%s' "$1" | xclip -selection clipboard 2>/dev/null`, "--", val]);
      notify({ title: `${label} disalin`, body: val, level: "info", timeout: 1800 });
    } catch {}
  }

  async sendNote(cx, overrideText) {
    const w = this.currentWorker();
    const txt = (overrideText ?? this.msg).trim();
    if (!w || !txt || this.sending) return;
    this.sending = true;
    cx.notify();
    const aliveStr = w.terminal_alive ? `masih hidup (terminal ${w.live_terminal}, ${w.hc_status})` : "sudah berhenti";
    const wtState = w.git_info?.exists ? "masih ada" : "hilang";
    try {
      const res = await exec("python3", [
        "-I", `${home()}/falcon/scripts/worker.py`, "send-falcon",
        `[Kanban ${w.name}] ${txt}`,
        "--key", `kanban:${w.name}`,
        "--context", `Item: ${w.summary} | status ${w.ui_status}, fase ${w.phase} | worker w-${w.name} ${aliveStr}`,
        "--context", `Sesi worker: uuid ${w.session_uuid || "-"} · engine ${w.engine} · branch ${w.branch || "-"} (dari ${w.base_branch || "main"}) · worktree ${w.worktree || "-"} (${wtState})`,
        "--context", `Terakhir: ${w.next || "-"}`,
        "--context", w.decision ? `Keputusan yang ditunggu: ${w.decision}` : "",
        "--context", `Detail lengkap: python3 -I ${home()}/falcon/scripts/tracker.py show ${w.name}`,
      ], { timeout: 30000 });
      let parsed = {};
      try { parsed = JSON.parse(res.stdout || "{}"); } catch {}
      if (res.code === 0 && parsed.ok) {
        if (!overrideText) { this.msg = ""; this.input.set_value(""); }
        notify({ title: `Terkirim ke Falcon (${parsed.target ?? "ok"})`, body: `[${w.name}] ${txt}`, level: "success", timeout: 2500 });
      } else {
        notify({ title: "Gagal mengirim ke Falcon", body: parsed.error || res.stderr || "Gagal kirim", level: "error", timeout: 5000 });
      }
    } catch (e) {
      notify({ title: "Gagal mengirim ke Falcon", body: String(e), level: "error", timeout: 5000 });
    }
    this.sending = false;
    await this.reload(cx);
  }

  async setStatus(w, cmd, cx) {
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/tracker.py`, cmd, w.name, "--note", `${cmd} via Kanban`]);
      notify({ title: `Worker ${w.name}: ${cmd}`, level: "success", timeout: 2000 });
      if (cmd === "done" || cmd === "drop") this.selected = null;
    } catch {}
    await this.reload(cx);
  }

  async unblockWorker(w, cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "unblock", w.name]);
      const out = res.code === 0 ? JSON.parse(res.stdout) : {};
      if (out.unblocked) {
        notify({ title: `Workspace w-${w.name} diizinkan`, level: "success", timeout: 2200 });
      } else if (out.needs_review) {
        notify({ title: `w-${w.name}: baca perintahnya`, body: "Pilih opsi 1–4 langsung di modal atau tab worker", level: "info", timeout: 4000 });
      }
    } catch {}
    await this.reload(cx);
  }

  async choosePermission(w, optNum, fp, cx) {
    try {
      const res = await exec("python3", [
        "-I", `${home()}/falcon/scripts/worker.py`, "unblock", w.name,
        "--choice", String(optNum), "--expect", String(fp || ""),
      ], { timeout: 20000 });
      let out = {};
      try { out = JSON.parse(res.stdout || "{}"); } catch {}
      if (res.code === 0 && out.unblocked) {
        notify({ title: `w-${w.name}: opsi ${optNum} dikirim`, body: out.label || "", level: "success", timeout: 2400 });
      } else {
        notify({ title: `w-${w.name}: gagal mengirim pilihan`, body: out.error || res.stderr || "Periksa dialog terbaru", level: "warning", timeout: 4000 });
      }
    } catch (e) {
      notify({ title: "Gagal mengirim pilihan", body: String(e), level: "error", timeout: 3500 });
    }
    await this.reload(cx);
  }

  async chooseDecision(w, choiceText, cx) {
    try {
      let res;
      if (w.decision_inbox_id) {
        res = await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "choose", w.decision_inbox_id, choiceText], { timeout: 30000 });
      } else {
        res = await exec("python3", [
          "-I", `${home()}/falcon/scripts/worker.py`, "send-falcon",
          `[Kanban ${w.name}] pilih: ${choiceText}`,
          "--key", `kanban:${w.name}`,
          "--context", `Pertanyaan: ${w.decision || "-"}`,
        ], { timeout: 30000 });
      }
      let parsed = {};
      try { parsed = JSON.parse(res.stdout || "{}"); } catch {}
      const ok = res.code === 0 && (parsed.ok || parsed?.dispatch?.ok);
      notify({
        title: ok ? `Pilihan dikirim ke Falcon` : "Gagal mengirim pilihan",
        body: ok ? `${w.name}: ${choiceText}` : (parsed.error || parsed?.dispatch?.error || "Cek tab Falcon"),
        level: ok ? "success" : "error",
        timeout: 3000,
      });
    } catch {}
    await this.reload(cx);
  }

  async focusWorkerTab(w) {
    try {
      setShared("falcon.selectedWorker", w.name);
      await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "focus", w.name]);
      closeOverlay(props().overlay);
    } catch {}
  }

  currentWorker() {
    if (!this.selected) return null;
    const all = shared("falcon.data")?.all_workers ?? [];
    return all.find((x) => x.name === this.selected) ?? null;
  }

  colCard(w, accent) {
    const uiSt = w.ui_status ?? w.status ?? "working";
    const isBlocked = uiSt === "blocked";
    const isNeeds = uiSt === "needs_decision" || isBlocked;
    const kindLabel = (w.kind ?? "kode").toUpperCase();
    const phaseLabel = w.phase === "ship" ? "RILIS" : "BIKIN";
    const stLabel =
      isBlocked ? "IZIN" :
      uiSt === "needs_decision" ? "PUTUSAN" :
      uiSt === "working" ? "KERJA" :
      uiSt === "idle" ? "DONE" : uiSt.toUpperCase();

    return v_flex()
      .id(`fk-c-${w.name}`)
      .p(10)
      .gap(4)
      .rounded(3)
      .border_1()
      .border_color(isBlocked ? "#facc15" : isNeeds ? "#d7ff00" : accent)
      .bg(isNeeds ? "#0d0f06" : "#090909")
      .cursor_pointer()
      .hover((s) => s.bg("#12140c"))
      .on_click((_e, cx) => { this.selected = w.name; cx.notify(); })
      .child(
        h_flex()
          .items_center()
          .gap(4)
          .child(div().flex_1().truncate().text_size(12).font_bold().text_color("#f1f2ea").child(w.name))
          .child(div().text_size(9.3).text_color("#7c7e73").child(w.age_label ?? ""))
      )
      .child(div().text_size(10.5).text_color("#a9ab9f").child(w.summary ?? ""))
      .child(
        h_flex()
          .gap(4)
          .pt(2)
          .child(div().px(4).py(1).rounded(2).border_1().border_color("#2a2d25").text_color("#b4b6aa").text_size(8.3).font_bold().child(kindLabel))
          .child(div().px(4).py(1).rounded(2).border_1().border_color(w.phase === "ship" ? "#fb7185" : "#38e8ff").text_color(w.phase === "ship" ? "#fda4af" : "#7dd3fc").text_size(8.3).font_bold().child(phaseLabel))
          .child(
            div()
              .px(4)
              .py(1)
              .rounded(2)
              .bg(isBlocked ? "#facc15" : uiSt === "needs_decision" ? "#d7ff00" : (uiSt === "idle" || uiSt === "done") ? "#4ade80" : "#161226")
              .text_color(isBlocked || uiSt === "needs_decision" || uiSt === "idle" || uiSt === "done" ? "#000000" : "#c4b5fd")
              .text_size(8.3)
              .font_bold()
              .child(stLabel)
          )
      )
      .child(div().text_size(9).text_color("#6f7368").child(`w-${w.name} · ${w.engine ?? "agy"}`))
      .when(isBlocked, (el) =>
        el.child(div().mt(2).p(6).rounded(2).bg("#facc15").text_color("#000000").text_size(10).font_bold().child("! Menunggu izin akses folder di tab worker"))
      )
      .when(Boolean(w.decision), (el) =>
        el.child(div().mt(2).p(6).rounded(2).bg("#d7ff00").text_color("#000000").text_size(10).font_bold().child(`? ${w.decision}`))
      )
      .when((w.decision_options ?? []).length > 0 && isNeeds, (el) =>
        el.child(
          v_flex()
            .gap(4)
            .pt(3)
            .children(
              (w.decision_options ?? []).slice(0, 3).map((opt, idx) =>
                h_flex()
                  .id(`fk-opt-${w.name}-${idx}`)
                  .px(7)
                  .py(5)
                  .gap(5)
                  .items_center()
                  .rounded(2)
                  .border_1()
                  .border_color("#464b22")
                  .bg("#15170e")
                  .cursor_pointer()
                  .hover((s) => s.border_color("#d7ff00").bg("#141709"))
                  .on_mouse_down("left", (_e, cx2) => cx2.stop_propagation())
                  .on_click((_e, cx2) => { cx2.stop_propagation(); this.chooseDecision(w, opt, cx2); })
                  .child(div().size(6).flex_none().bg("#d7ff00").rounded(1))
                  .child(div().flex_1().truncate().text_size(9.5).font_semibold().text_color("#f1f2ea").child(opt))
                  .child(div().flex_none().text_size(8.5).font_bold().text_color("#d7ff00").child("PILIH"))
              )
            )
        )
      )
      .when(Boolean(w.pr_ref), (el) =>
        el.child(div().truncate().text_size(9.3).font_semibold().text_color("#818cf8").child(`PR ${w.pr_ref}`))
      )
      .when(Boolean(w.next), (el) =>
        el.child(div().truncate().text_size(9.5).text_color("#8b8d82").child(`→ ${w.next}`))
      );
  }

  render() {
    const data = shared("falcon.data");
    const board = data?.board ?? { queued: [], working: [], needs_decision: [], done: [] };
    const c = data?.counts ?? {};
    const coordName = data?.coordinator?.name ?? "falcon";
    const coordTitle = coordName.charAt(0).toUpperCase() + coordName.slice(1);
    const maxW = data?.max_workers ?? 20;
    const detailW = this.currentWorker();
    const urgentTotal = (c.workers_decision ?? 0) + (c.izin_live ?? 0);

    // SESI WORKER MODAL VIEW (100% matching t_0526.png & t_0535.png)
    if (detailW) {
      const openList = data?.workers ?? [];
      const uiSt = detailW.ui_status ?? detailW.status ?? "working";
      const gitInfo = detailW.git_info ?? { exists: true };
      const statusHeadline =
        uiSt === "blocked"
          ? `${detailW.name}: ${detailW.permission_prompt?.kind === "command" ? `menunggu izin perintah (${detailW.permission_prompt.command || "-"})` : "menunggu izin di tab worker"}` :
        uiSt === "needs_decision" ? `${detailW.name}: menunggu keputusan Bos` :
        uiSt === "working" ? `${detailW.name}: sedang mengerjakan tugas` :
        `${detailW.name}: workernya udah selesai, nunggu dilihat`;
      const metaRow = (key, val, copyVal) =>
        h_flex()
          .py(4)
          .items_center()
          .gap(10)
          .border_b(1)
          .border_color("#121310")
          .child(div().w(86).flex_none().text_size(9.5).font_bold().text_color("#7c7e73").child(key))
          .child(div().flex_1().truncate().text_size(10.8).text_color("#f1f2ea").child(val))
          .when(Boolean(copyVal), (el) =>
            el.child(
              div()
                .id(`fk-cp-${key}`)
                .px(7)
                .py(2)
                .rounded(2)
                .border_1()
                .border_color("#2a2d25")
                .text_size(8.8)
                .font_bold()
                .text_color("#b4b6aa")
                .cursor_pointer()
                .hover((s) => s.border_color("#d7ff00").text_color("#f1f2ea"))
                .on_click(() => this.copyText(key, copyVal))
                .child("SALIN")
            )
          );

      const recentMsgs = detailW.recent_messages ?? [];

      return v_flex()
        .id("falcon-kanban-detail")
        .track_focus(this.handle)
        .on_key_down((e, cx) => { if (e.key === "escape") { this.selected = null; cx.notify(); cx.stop_propagation(); } })
        .size_full()
        .border_1()
        .border_color("#38e8ff")
        .bg("#000000")
        .child(
          h_flex()
            .h(58)
            .px(16)
            .gap(12)
            .items_center()
            .border_b(1)
            .border_color("#38e8ff")
            .bg("#040404")
            .child(div().text_size(16).font_bold().text_color("#d7ff00").child("SESI WORKER"))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .child(div().truncate().text_size(12.5).font_bold().text_color("#38e8ff").child(statusHeadline))
                .child(
                  div()
                    .truncate()
                    .text_size(9.8)
                    .text_color("#8b8d82")
                    .child(`Worker ${detailW.terminal_alive ? `masih jalan di ${detailW.live_terminal}` : "sudah berhenti"} · ke tab-nya, atau titip pesan ke ${coordTitle}`)
                )
            )
            .when(uiSt === "blocked" && detailW.permission_prompt?.kind !== "command", (el) =>
              el.child(
                div()
                  .id("fk-unblock-top")
                  .px(11)
                  .py(6)
                  .rounded(3)
                  .bg("#facc15")
                  .text_color("#000000")
                  .text_size(10.5)
                  .font_bold()
                  .cursor_pointer()
                  .on_click((_e, cx) => this.unblockWorker(detailW, cx))
                  .child(detailW.permission_prompt?.kind === "trust" ? "✓ IZINKAN FOLDER" : "BUKA TAB")
              )
            )
            .child(
              div()
                .id("fk-goto-tab")
                .px(12)
                .py(6)
                .rounded(3)
                .bg("#818cf8")
                .text_color("#000000")
                .text_size(10.5)
                .font_bold()
                .cursor_pointer()
                .on_click(() => this.focusWorkerTab(detailW))
                .child("KE TAB WORKER ↗")
            )
            .child(
              div()
                .id("fk-back")
                .px(10)
                .py(6)
                .rounded(3)
                .border_1()
                .border_color("#2a2d25")
                .text_color("#b4b6aa")
                .text_size(10.5)
                .font_bold()
                .cursor_pointer()
                .on_click((_e, cx) => { this.selected = null; cx.notify(); })
                .child("ESC ×")
            )
        )
        .child(
          h_flex()
            .px(14)
            .py(7)
            .gap(6)
            .items_center()
            .border_b(1)
            .border_color("#1f211b")
            .bg("#030303")
            .overflow_x_scroll()
            .child(div().text_size(9).font_bold().text_color("#7c7e73").child(`HIDUP ${openList.length}`))
            .children(
              openList.map((ow) =>
                div()
                  .id(`fk-sw-${ow.name}`)
                  .px(8)
                  .py(3)
                  .rounded(2)
                  .border_1()
                  .border_color(ow.name === detailW.name ? "#d7ff00" : "#3a3552")
                  .bg(ow.name === detailW.name ? "#d7ff00" : "#0b0a12")
                  .text_color(ow.name === detailW.name ? "#000000" : "#c4b5fd")
                  .text_size(9.8)
                  .font_bold()
                  .cursor_pointer()
                  .on_click((_e, cx) => { this.selected = ow.name; cx.notify(); })
                  .child(`◆ ${ow.name}`)
              )
            )
        )
        .child(
          v_flex()
            .id("fk-det-scroll")
            .flex_1()
            .min_h(0)
            .overflow_y_scroll()
            .p(16)
            .gap(12)
            .when(uiSt === "blocked" && detailW.permission_prompt?.kind === "command" && (detailW.permission_prompt.options ?? []).length > 0, (el) => {
              const pp = detailW.permission_prompt;
              return el.child(
                v_flex()
                  .p(12)
                  .gap(6)
                  .rounded(4)
                  .border_1()
                  .border_color("#facc15")
                  .bg("#121004")
                  .child(
                    h_flex()
                      .gap(8)
                      .items_center()
                      .child(div().px(6).py(2).rounded(3).bg("#facc15").text_color("#000000").text_size(9.5).font_bold().child("IZIN PERINTAH"))
                      .child(div().flex_1().text_size(12).font_bold().text_color("#fde047").child(pp.command || "-"))
                  )
                  .when(Boolean(pp.reason), (e) =>
                    e.child(div().text_size(10.5).text_color("#d4d6c8").child(pp.reason))
                  )
                  .child(
                    v_flex()
                      .gap(5)
                      .pt(3)
                      .children(
                        pp.options.map((opt) => {
                          const isDeny = (opt.label || "").toLowerCase().startsWith("no");
                          const isOne = opt.number === 1;
                          return div()
                            .id(`fk-perm-${detailW.name}-${opt.number}`)
                            .px(10)
                            .py(6)
                            .rounded(4)
                            .border_1()
                            .border_color(isDeny ? "#5c202a" : isOne ? "#d7ff00" : "#2f3329")
                            .bg(isDeny ? "#1f0b10" : isOne ? "#1a1f07" : "#0b0c09")
                            .text_color(isDeny ? "#fda4af" : isOne ? "#d7ff00" : "#f1f2ea")
                            .text_size(10.5)
                            .font_semibold()
                            .cursor_pointer()
                            .hover((s) => s.opacity(0.9))
                            .on_click((_e, cx) => this.choosePermission(detailW, opt.number, pp.fingerprint, cx))
                            .child(`${opt.number}. ${opt.label}`);
                        })
                      )
                  )
              );
            })
            .when(Boolean(detailW.decision) && (detailW.decision_options ?? []).length > 0, (el) =>
              el.child(
                v_flex()
                  .gap(5)
                  .child(
                    h_flex()
                      .items_center()
                      .child(div().flex_1().text_size(9.3).font_bold().text_color("#d7ff00").child("00 / PILIHAN KEPUTUSAN · KLIK UNTUK KIRIM"))
                      .when(Boolean(detailW.decision_inbox_id), (e2) =>
                        e2.child(
                          div()
                            .id("fk-open-inbox")
                            .text_size(9.3)
                            .font_bold()
                            .text_color("#38e8ff")
                            .cursor_pointer()
                            .on_click(() => {
                              closeOverlay(props().overlay);
                              openOverlay({ mod: "falcon-inbox", kind: "dialog", width: 0.94, height: 0.9, frame: "none", props: { item: detailW.decision_inbox_id } });
                            })
                            .child(`BUKA INBOX ${detailW.decision_inbox_id.toUpperCase()} ▸`)
                        )
                      )
                  )
                  .child(div().p(9).rounded(3).bg("#d7ff00").text_size(11.5).font_bold().text_color("#000000").child(`? ${detailW.decision}`))
                  .children(
                    (detailW.decision_options ?? []).map((opt, idx) =>
                      h_flex()
                        .id(`fk-dopt-${idx}`)
                        .p(9)
                        .gap(8)
                        .items_center()
                        .rounded(3)
                        .border_1()
                        .border_color("#464b22")
                        .bg("#0a0c05")
                        .cursor_pointer()
                        .hover((s) => s.border_color("#d7ff00").bg("#141709"))
                        .on_click((_e, cx) => this.chooseDecision(detailW, opt, cx))
                        .child(div().size(7).bg("#d7ff00").rounded(1))
                        .child(div().flex_1().text_size(11).font_semibold().text_color("#f1f2ea").child(opt))
                        .child(div().text_size(9.5).font_bold().text_color("#d7ff00").child("PILIH ▸"))
                    )
                  )
              )
            )
            .when(Boolean(detailW.report), (el) =>
              el.child(
                v_flex()
                  .gap(4)
                  .child(div().text_size(9.3).font_bold().text_color("#4ade80").child("01 / RINGKASAN LAPORAN"))
                  .child(div().p(11).rounded(3).border_1().border_color("#1f211b").bg("#090909").text_size(11).text_color("#e5e7dc").child(detailW.report))
              )
            )
            .child(
              v_flex()
                .gap(4)
                .child(div().text_size(9.3).font_bold().text_color("#f472b6").child("02 / SESI WORKER"))
                .child(
                  v_flex()
                    .p(12)
                    .rounded(3)
                    .border_1()
                    .border_color("#1f211b")
                    .bg("#090909")
                    .child(metaRow("SESSION", detailW.session_uuid || "(belum ada percakapan)", detailW.session_uuid))
                    .child(metaRow("TRANSCRIPT", `${detailW.transcript_kb ?? 0} KB · aktivitas terakhir ${detailW.last_activity_label ?? "-"} (${detailW.age_label ?? "-"} lalu)`, ""))
                    .child(metaRow("TAB", `w-${detailW.name} · ${detailW.live_terminal || "-"} · ${detailW.hc_status || "-"} · ${detailW.engine ?? "agy"}`, ""))
                    .child(metaRow("BRANCH", `${detailW.branch || "-"} ← ${detailW.base_branch || "main"}`, detailW.branch))
                    .child(metaRow("WORKTREE", `${detailW.worktree || "-"}  ${gitInfo.exists ? "✓ masih ada" : "✗ hilang"}`, detailW.worktree))
                    .child(metaRow("REPO", detailW.repo || "-", detailW.repo))
                )
            )
            .child(
              v_flex()
                .gap(5)
                .child(div().text_size(9.3).font_bold().text_color("#f472b6").child("03 / PERCAKAPAN TERAKHIR DI SESI"))
                .children(
                  recentMsgs.length > 0
                    ? recentMsgs.map((m) =>
                        v_flex()
                          .p(10)
                          .gap(3)
                          .rounded(3)
                          .border_1()
                          .border_color("#243b42")
                          .bg("#06090a")
                          .child(div().text_size(9.3).font_bold().text_color("#38e8ff").child(`${m.role} · ${m.ts}`))
                          .child(div().text_size(10.6).text_color("#e5e7dc").child(m.text))
                      )
                    : [
                        div()
                          .p(10)
                          .rounded(3)
                          .border_1()
                          .border_color("#1f211b")
                          .bg("#090909")
                          .text_size(10.5)
                          .text_color("#8b8d82")
                          .child(
                            uiSt === "blocked"
                              ? (detailW.permission_prompt?.kind === "command"
                                  ? "Worker sedang menunggu izin perintah di atas — pilih opsi 1–4 atau jawab langsung di tab worker."
                                  : "Worker belum memulai percakapan karena masih menunggu konfirmasi izin akses folder (klik ✓ IZINKAN FOLDER di atas).")
                              : "Belum ada respons model yang tercatat di sesi ini."
                          ),
                      ]
                )
            )
            .child(
              v_flex()
                .gap(5)
                .child(div().text_size(9.3).font_bold().text_color("#f472b6").child(`04 / RIWAYAT (${(detailW.history ?? []).length})`))
                .children(
                  (detailW.history ?? []).map((h) =>
                    h_flex()
                      .p(7)
                      .gap(10)
                      .rounded(2)
                      .border_1()
                      .border_color("#141511")
                      .bg("#080808")
                      .child(div().w(78).flex_none().text_size(9.3).text_color("#7c7e73").child((h.ts ?? "").slice(5, 16).replace("T", " ")))
                      .child(div().w(66).flex_none().text_size(9.3).font_bold().text_color("#a78bfa").child(h.action ?? ""))
                      .child(div().flex_1().text_size(10).text_color("#d4d6c8").child(h.detail ?? ""))
                  )
                )
            )
        )
        .child(
          v_flex()
            .p(12)
            .gap(7)
            .border_t(1)
            .border_color("#1f211b")
            .bg("#040404")
            .child(
              h_flex()
                .gap(8)
                .items_center()
                .child(div().text_size(9.8).font_bold().text_color("#d7ff00").child(`KIRIM KE ${coordName.toUpperCase()} · ${detailW.name.toUpperCase()}`))
                .child(div().flex_1().text_size(9.5).text_color(detailW.last_dispatch_label ? "#4ade80" : "#7c7e73").child(detailW.last_dispatch_label || "klik salah satu di bawah atau tulis sendiri"))
            )
            .child(
              h_flex()
                .gap(6)
                .child(div().id("fk-q1").px(8).py(4).rounded(2).border_1().border_color("#2a2d25").text_size(9.8).font_semibold().text_color("#f1f2ea").cursor_pointer().hover((s) => s.border_color("#d7ff00")).on_click((_e, cx) => this.sendNote(cx, "lanjutkan sesuai keputusan terakhir")).child("⟳ LANJUT + KEPUTUSAN"))
                .child(div().id("fk-q2").px(8).py(4).rounded(2).border_1().border_color("#2a2d25").text_size(9.8).font_semibold().text_color("#f1f2ea").cursor_pointer().hover((s) => s.border_color("#d7ff00")).on_click((_e, cx) => this.sendNote(cx, "ringkas status dan temuan terbaru worker ini")).child("? RINGKAS STATUSNYA"))
                .child(div().id("fk-q3").px(8).py(4).rounded(2).border_1().border_color("#4ade80").text_size(9.8).font_bold().text_color("#4ade80").cursor_pointer().on_click((_e, cx) => this.setStatus(detailW, "done", cx)).child("✓ TUTUP (DONE)"))
                .child(div().id("fk-q4").px(8).py(4).rounded(2).border_1().border_color("#fb7185").text_size(9.8).font_bold().text_color("#fb7185").cursor_pointer().on_click((_e, cx) => this.setStatus(detailW, "drop", cx)).child("× DROP"))
            )
            .child(
              h_flex()
                .gap(8)
                .child(Input.new(this.input).flex_1().h(35).px(10).rounded(3).border_1().border_color("#2a2d25").bg("#000000").text_size(12).text_color("#f1f2ea"))
                .child(
                  div()
                    .id("fk-send-note")
                    .px(13)
                    .h(35)
                    .flex()
                    .items_center()
                    .rounded(3)
                    .bg("#d7ff00")
                    .text_color("#000000")
                    .text_size(10.8)
                    .font_bold()
                    .cursor_pointer()
                    .on_click((_e, cx) => this.sendNote(cx))
                    .child(this.sending ? "MENGIRIM..." : `KIRIM KE ${coordName.toUpperCase()}`)
                )
            )
        );
    }

    const header = h_flex()
      .h(56)
      .px(16)
      .gap(12)
      .items_center()
      .border_b(2)
      .border_color("#d7ff00")
      .bg("#040404")
      .child(
        v_flex()
          .flex_1()
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .child(div().text_size(18).font_bold().text_color("#f1f2ea").child("KANBAN"))
              .child(div().text_size(12).font_semibold().text_color(urgentTotal > 0 ? "#fb923c" : "#8b8d82").child(`${urgentTotal} item perlu dijawab`))
          )
          .child(div().text_size(9.8).text_color("#7c7e73").child(`${c.workers_open ?? 0} item buka · batas ${maxW} worker · klik kartu untuk buka SESI WORKER`))
      )
      .child(
        div()
          .px(10)
          .py(4)
          .rounded(3)
          .border_1()
          .border_color("#d7ff00")
          .text_size(10.5)
          .font_bold()
          .text_color("#f1f2ea")
          .child(`WORKER ${c.workers_open ?? 0}/${maxW}`)
      )
      .child(
        div()
          .px(10)
          .py(4)
          .rounded(3)
          .bg("#d7ff00")
          .text_color("#000000")
          .text_size(10.5)
          .font_bold()
          .child(`PUTUSAN ${urgentTotal}`)
      )
      .child(
        div()
          .id("fk-close")
          .px(10)
          .py(5)
          .rounded(3)
          .border_1()
          .border_color("#2a2d25")
          .text_color("#b4b6aa")
          .text_size(10.5)
          .font_bold()
          .cursor_pointer()
          .on_click(() => closeOverlay(props().overlay))
          .child("ESC ×")
      );

    const col = (idx, title, accent, list, emptyText) =>
      v_flex()
        .flex_1()
        .min_w(0)
        .h_full()
        .rounded(3)
        .border_1()
        .border_color(accent)
        .bg("#030303")
        .child(
          h_flex()
            .h(34)
            .px(10)
            .items_center()
            .border_b(1)
            .border_color(accent)
            .bg("#090909")
            .child(div().flex_1().text_size(9.8).font_bold().text_color(accent).child(`${idx}  ${title}`))
            .child(div().px(5).py(1).rounded(2).bg(accent).text_color("#000000").text_size(8.8).font_bold().child(`${list.length}`))
        )
        .child(
          v_flex()
            .id(`fk-col-${idx}`)
            .flex_1()
            .min_h(0)
            .overflow_y_scroll()
            .p(8)
            .gap(7)
            .children(
              list.length > 0
                ? list.map((w) => this.colCard(w, accent))
                : [div().p(8).text_size(10.8).text_color("#6f7368").child(emptyText)]
            )
        );

    return v_flex()
      .id("falcon-kanban-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .size_full()
      .border_1()
      .border_color("#d7ff00")
      .bg("#000000")
      .child(header)
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .p(12)
          .gap(10)
          .child(col("01", "ANTRE", "#38e8ff", board.queued, "Belum ada yang mampir"))
          .child(col("02", "DIKERJAIN", "#a78bfa", board.working, "Belum ada worker aktif"))
          .child(col("03", "PERLU DIJAWAB", "#d7ff00", board.needs_decision, "Tidak ada keputusan tertunda"))
          .child(col("04", "SELESAI", "#4ade80", board.done, "Nunggu giliran"))
      );
  }
}
