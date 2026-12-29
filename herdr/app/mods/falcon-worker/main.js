import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home, exec, readTextFile, run, theme, shared, setShared, notify } from "herdr";

const ACTION_COLOR = {
  set: { bg: "#3a2a12", fg: "#facc15" },
  report: { bg: "#152830", fg: "#38e8ff" },
  progress: { bg: "#130f20", fg: "#c4b5fd" },
  worker: { bg: "#1f2416", fg: "#d7ff00" },
  added: { bg: "#1c3323", fg: "#4ade80" },
  done: { bg: "#1c3323", fg: "#4ade80" },
};

export default class FalconWorker extends View {
  init() {
    this.tab = "ringkas";
    this.promptText = "";
    this.loadedFor = "";
  }

  async loadPrompt(w, cx) {
    const pf = w?.worker?.prompt_file;
    if (!pf || pf === this.loadedFor) return;
    this.loadedFor = pf;
    try {
      const txt = await readTextFile(pf);
      this.promptText = txt ?? "";
      cx.notify();
    } catch {}
  }

  async refreshNow(cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (res.code === 0 && res.stdout) {
        setShared("falcon.data", JSON.parse(res.stdout));
        cx.notify();
      }
    } catch {}
  }

  async copyPath(path) {
    if (!path) return;
    try {
      await exec("sh", ["-c", `printf '%s' "$1" | wl-copy 2>/dev/null || printf '%s' "$1" | xclip -selection clipboard 2>/dev/null`, "--", path]);
      notify({ title: "Path disalin", body: path, level: "info", timeout: 2000 });
    } catch {}
  }

  async openFolder(w) {
    await this.focusTab(w);
    run("layout.select", { stack: "panel-body", child: "files" });
    run("layout.show", { id: "panel" });
  }

  async focusTab(w) {
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "focus", w.name]);
    } catch {}
  }

  async unblockWorker(w, cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "unblock", w.name]);
      const out = res.code === 0 ? JSON.parse(res.stdout) : {};
      if (out.unblocked) {
        notify({ title: `Workspace w-${w.name} diizinkan`, level: "success", timeout: 2200 });
      } else if (out.needs_review) {
        notify({ title: `w-${w.name}: baca perintahnya`, body: "Pilih opsi 1–4 langsung di atas", level: "info", timeout: 4000 });
      }
    } catch {}
    await this.refreshNow(cx);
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
    await this.refreshNow(cx);
  }

  render() {
    const t = theme();
    const data = shared("falcon.data");
    const selName = shared("falcon.selectedWorker");
    const workers = data?.all_workers ?? [];
    const w = workers.find((x) => x.name === selName) ?? data?.workers?.[0] ?? null;

    const head = h_flex()
      .h(40)
      .px(10)
      .gap(4)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .child(div().text_size(11).font_bold().text_color(t.foreground).child("WORKER"))
          .child(div().truncate().text_size(9).text_color(t.dim).child(w ? w.name : "belum dipilih"))
      )
      .children(
        ["ringkas", "detail", "riwayat"].map((k) =>
          div()
            .id(`fw-tab-${k}`)
            .px(7)
            .py(3)
            .rounded(3)
            .border_1()
            .border_color(this.tab === k ? "#d7ff00" : "#1f211b")
            .bg(this.tab === k ? "#d7ff00" : "#00000000")
            .text_color(this.tab === k ? "#000000" : t.muted)
            .text_size(9)
            .font_bold()
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.tab = k;
              if (k === "detail" && w) this.loadPrompt(w, cx);
              cx.notify();
            })
            .child(k.toUpperCase())
        )
      )
      .child(
        div()
          .id("fw-board")
          .px(7)
          .py(3)
          .rounded(3)
          .border_1()
          .border_color(t.border)
          .text_color(t.muted)
          .text_size(9)
          .font_bold()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("layout.select", { stack: "panel-body", child: "falcon-board" }))
          .child("BOARD ▸")
      )
      .child(
        div()
          .id("fw-ref")
          .px(6)
          .py(3)
          .rounded(3)
          .border_1()
          .border_color(t.border)
          .text_color(t.muted)
          .text_size(9.5)
          .cursor_pointer()
          .on_click((_e, cx) => this.refreshNow(cx))
          .child("↻")
      );

    if (!w) {
      return v_flex()
        .size_full()
        .bg("#000000")
        .border_l(1)
        .border_color(t.border)
        .child(head)
        .child(div().p(14).text_size(12).text_color(t.dim).child("Pilih worker di sidebar atau Board untuk melihat detail."));
    }

    const isShip = w.phase === "ship";
    const uiSt = w.ui_status ?? w.status ?? "working";
    const cost = Number(w.cost_usd ?? 0);
    const todayCost = Number(w.today_cost_usd ?? cost);
    const ctxPct = Number(w.context_pct ?? 0);
    const calls = Number(w.calls ?? 0);
    const gitInfo = w.git_info ?? { exists: true, branch: w.branch || "-", upstream_label: "belum upstream" };
    const statusChip =
      uiSt === "blocked" ? `IZIN ${w.age_label ?? ""}` :
      uiSt === "working" ? `WORKING ${w.age_label ?? ""}` :
      uiSt === "needs_decision" ? `PUTUSAN ${w.age_label ?? ""}` :
      `IDLE ${w.age_label ?? ""}`;

    const ringkas = v_flex()
      .gap(9)
      .child(
        v_flex()
          .p(11)
          .gap(6)
          .rounded(4)
          .border_1()
          .border_color(uiSt === "blocked" ? "#facc15" : uiSt === "working" ? "#a78bfa" : "#2a2d25")
          .bg("#090909")
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(div().flex_1().truncate().text_size(14).font_bold().text_color("#f1f2ea").child(w.name.toUpperCase()))
              .child(
                div()
                  .px(6)
                  .py(2)
                  .rounded(2)
                  .bg(uiSt === "blocked" ? "#facc15" : uiSt === "working" ? "#161226" : "#141511")
                  .text_color(uiSt === "blocked" ? "#000000" : uiSt === "working" ? "#c4b5fd" : "#b4b6aa")
                  .text_size(8.8)
                  .font_bold()
                  .child(statusChip.trim())
              )
          )
          .child(div().text_size(10.8).text_color("#a9ab9f").child(w.summary ?? ""))
          .child(
            h_flex()
              .gap(2)
              .child(div().flex_1().h(18).rounded(2).bg("#d7ff00").flex().items_center().justify_center().text_size(9).font_bold().text_color("#000000").child("BIKIN"))
              .child(
                div()
                  .flex_1()
                  .h(18)
                  .rounded(2)
                  .bg(isShip ? "#4ade80" : "#12130f")
                  .flex()
                  .items_center()
                  .justify_center()
                  .text_size(9)
                  .font_bold()
                  .text_color(isShip ? "#000000" : "#7c7e73")
                  .child("RILIS")
              )
          )
          .child(
            h_flex()
              .gap(5)
              .items_center()
              .child(div().text_size(9).text_color("#8b8d82").child(`FASE ${isShip ? "2/2" : "1/2"}`))
              .child(div().px(4).py(1).rounded(2).bg("#d7ff00").text_color("#000000").text_size(8.5).font_bold().child(isShip ? "RILIS" : "BIKIN"))
              .child(div().text_size(9).text_color("#7c7e73").child(`→ ${isShip ? "SELESAI" : "RILIS"} · ${(w.engine ?? "agy").toUpperCase()}`))
          )
      )
      .when(uiSt === "blocked", (el) => {
        const pp = w.permission_prompt;
        if (pp?.kind === "command" && (pp.options ?? []).length > 0) {
          return el.child(
            v_flex()
              .p(10)
              .gap(5)
              .rounded(4)
              .border_1()
              .border_color("#facc15")
              .bg("#121004")
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(div().px(5).py(1).rounded(2).bg("#facc15").text_color("#000000").text_size(8.8).font_bold().child("IZIN PERINTAH"))
                  .child(div().flex_1().truncate().text_size(11).font_bold().text_color("#fde047").child(pp.command || "-"))
              )
              .when(Boolean(pp.reason), (e) =>
                e.child(div().text_size(9.8).text_color("#d4d6c8").child(pp.reason))
              )
              .child(
                v_flex()
                  .gap(4)
                  .pt(2)
                  .children(
                    pp.options.map((opt) => {
                      const isDeny = (opt.label || "").toLowerCase().startsWith("no");
                      const isOne = opt.number === 1;
                      return div()
                        .id(`fw-perm-${w.name}-${opt.number}`)
                        .px(8)
                        .py(5)
                        .rounded(3)
                        .border_1()
                        .border_color(isDeny ? "#5c202a" : isOne ? "#d7ff00" : "#2f3329")
                        .bg(isDeny ? "#1f0b10" : isOne ? "#1a1f07" : "#0b0c09")
                        .text_color(isDeny ? "#fda4af" : isOne ? "#d7ff00" : "#f1f2ea")
                        .text_size(9.8)
                        .font_semibold()
                        .cursor_pointer()
                        .hover((s) => s.opacity(0.9))
                        .on_click((_e, cx) => this.choosePermission(w, opt.number, pp.fingerprint, cx))
                        .child(`${opt.number}. ${opt.label}`);
                    })
                  )
              )
          );
        }
        return el.child(
          h_flex()
            .p(9)
            .gap(8)
            .items_center()
            .rounded(4)
            .bg("#facc15")
            .child(
              div()
                .flex_1()
                .text_size(10.5)
                .font_bold()
                .text_color("#000000")
                .child(pp?.kind === "trust" ? "Worker tertahan menunggu izin akses folder." : "Worker tertahan menunggu izin di tab terminalnya.")
            )
            .child(
              div()
                .id("fw-unblock")
                .px(8)
                .py(4)
                .rounded(3)
                .bg("#000000")
                .text_color("#facc15")
                .text_size(9.5)
                .font_bold()
                .cursor_pointer()
                .on_click((_e, cx) => this.unblockWorker(w, cx))
                .child(pp?.kind === "trust" ? "✓ IZINKAN" : "BUKA TAB")
            )
        );
      })
      .child(
        v_flex()
          .p(10)
          .gap(5)
          .rounded(4)
          .border_1()
          .border_color("#524518")
          .bg("#080808")
          .child(div().text_size(8.8).font_bold().text_color("#facc15").child("LANGKAH BERIKUTNYA"))
          .child(div().text_size(10.8).text_color("#f1f2ea").child(w.next ?? "-"))
          .child(
            h_flex()
              .gap(5)
              .pt(3)
              .child(
                div()
                  .id("fw-folder")
                  .px(8)
                  .py(4)
                  .rounded(3)
                  .border_1()
                  .border_color("#2a2d25")
                  .text_color("#f1f2ea")
                  .text_size(9.5)
                  .font_semibold()
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => this.openFolder(w))
                  .child("FOLDER")
              )
              .child(
                div()
                  .id("fw-copy")
                  .px(8)
                  .py(4)
                  .rounded(3)
                  .border_1()
                  .border_color("#2a2d25")
                  .text_color("#f1f2ea")
                  .text_size(9.5)
                  .font_semibold()
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => this.copyPath(w.worktree || w.repo))
                  .child("SALIN PATH")
              )
              .child(
                div()
                  .id("fw-focus")
                  .px(8)
                  .py(4)
                  .rounded(3)
                  .bg("#d7ff00")
                  .text_color("#000000")
                  .text_size(9.5)
                  .font_bold()
                  .cursor_pointer()
                  .on_click(() => this.focusTab(w))
                  .child("KE TAB ↗")
              )
          )
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .p(10)
              .gap(3)
              .rounded(4)
              .border_1()
              .border_color("#f472b6")
              .bg("#080808")
              .child(div().text_size(8.8).font_bold().text_color("#9ca094").child("BIAYA"))
              .child(div().text_size(17).font_bold().text_color("#f472b6").child(cost > 0 ? `≈$${cost.toFixed(2)}` : "—"))
              .child(div().text_size(9).text_color("#7c7e73").child(cost > 0 ? `hari ini $${todayCost.toFixed(2)}` : "belum ada token"))
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .p(10)
              .gap(4)
              .rounded(4)
              .border_1()
              .border_color("#4ade80")
              .bg("#080808")
              .child(div().text_size(8.8).font_bold().text_color("#9ca094").child("KONTEKS"))
              .child(div().text_size(17).font_bold().text_color("#4ade80").child(ctxPct > 0 ? `${ctxPct.toFixed(1)}%` : "—"))
              .child(
                h_flex()
                  .h(5)
                  .w_full()
                  .rounded(2)
                  .bg("#12130f")
                  .child(div().h_full().w(`${Math.min(100, ctxPct)}%`).rounded(2).bg("#4ade80"))
              )
              .child(div().truncate().text_size(9).text_color("#7c7e73").child(w.context_label || "belum ada token"))
          )
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .p(10)
              .gap(3)
              .rounded(4)
              .border_1()
              .border_color("#fb923c")
              .bg("#080808")
              .child(div().text_size(8.8).font_bold().text_color("#9ca094").child("GIT"))
              .child(div().truncate().text_size(12).font_bold().text_color(gitInfo.exists ? "#fb923c" : "#fb7185").child(gitInfo.upstream_label))
              .child(div().truncate().text_size(9.3).text_color("#8b8d82").child(gitInfo.branch || w.branch || "-"))
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .p(10)
              .gap(3)
              .rounded(4)
              .border_1()
              .border_color("#38e8ff")
              .bg("#080808")
              .child(div().text_size(8.8).font_bold().text_color("#9ca094").child("AKTIVITAS"))
              .child(div().text_size(14).font_bold().text_color("#38e8ff").child(`${w.age_label ?? "0m"} lalu`))
              .child(div().truncate().text_size(9).text_color("#7c7e73").child(calls > 0 ? `${calls} panggilan · ${w.last_report_label ?? ""}` : `mulai ${w.origin_date_label ?? ""}`))
          )
      )
      .when(Boolean(w.origin_task), (el) =>
        el.child(
          v_flex()
            .p(10)
            .gap(4)
            .rounded(4)
            .border_1()
            .border_color("#1f211b")
            .bg("#080808")
            .child(div().text_size(9.3).font_bold().text_color("#facc15").child(`▾ Asal tugas · ${w.origin_date_label ?? ""}`))
            .child(div().text_size(10.2).text_color("#b4b6aa").child(`"${w.origin_task}"`))
        )
      )
      .when(Boolean(w.report), (el) =>
        el.child(
          v_flex()
            .p(10)
            .gap(4)
            .rounded(4)
            .border_1()
            .border_color("#243b42")
            .bg("#080808")
            .child(div().text_size(9.3).font_bold().text_color("#38e8ff").child(`▾ Laporan terakhir · ${w.last_report_label ?? ""}`))
            .child(div().text_size(10.3).text_color("#d4d6c8").child(w.report))
        )
      )
      .child(
        v_flex()
          .p(10)
          .gap(5)
          .rounded(4)
          .border_1()
          .border_color("#332c47")
          .bg("#080808")
          .child(div().text_size(9.3).font_bold().text_color("#c4b5fd").child("▾ Progres terbaru"))
          .children(
            (w.history ?? []).slice(0, 6).map((h) =>
              h_flex()
                .gap(6)
                .child(div().flex_none().text_size(9.2).text_color("#7c7e73").child((h.ts ?? "").slice(5, 16).replace("T", " ")))
                .child(div().flex_1().text_size(9.8).text_color("#d4d6c8").child(h.detail ?? ""))
            )
          )
      );

    if (this.tab === "detail" && w.worker?.prompt_file && this.loadedFor !== w.worker.prompt_file) {
      this.loadPrompt(w, { notify: () => {} });
    }

    const detail = v_flex()
      .gap(8)
      .child(
        v_flex()
          .p(10)
          .gap(4)
          .rounded(4)
          .border_1()
          .border_color("#1f211b")
          .bg("#080808")
          .child(div().text_size(9.5).font_bold().text_color("#d7ff00").child("METADATA WORKER"))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Engine: ${w.engine ?? "agy"} ${w.model ? `(${w.model})` : ""}`))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Session: ${w.session_uuid || "-"}`))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Terminal: ${w.live_terminal || "-"} (${w.terminal_alive ? "masih hidup" : "mati"})`))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Branch: ${w.branch || "-"} ← ${w.base_branch || "main"}`))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Worktree: ${w.worktree || "-"} ${gitInfo.exists ? "✓" : "✗ hilang"}`))
          .child(div().text_size(10).text_color("#b4b6aa").child(`Repo: ${w.repo || "-"}`))
      )
      .child(
        v_flex()
          .p(10)
          .gap(4)
          .rounded(4)
          .border_1()
          .border_color("#1f211b")
          .bg("#080808")
          .child(div().text_size(9.5).font_bold().text_color("#38e8ff").child("CARA KERJA & BATASAN WORKER"))
          .child(div().text_size(10).text_color("#d4d6c8").child(this.promptText || "Memuat file instruksi worker..."))
      );

    const riwayat = v_flex()
      .gap(10)
      .when(Boolean(w.report), (el) =>
        el.child(
          v_flex()
            .gap(5)
            .child(div().text_size(9.5).font_bold().text_color("#4ade80").child(`01 / LAPORAN TERAKHIR · ${w.last_report_label ?? ""}`))
            .child(div().p(10).rounded(4).border_1().border_color("#274030").bg("#080808").text_size(10.5).text_color("#e5e7dc").child(w.report))
        )
      )
      .child(
        v_flex()
          .gap(6)
          .child(
            h_flex()
              .items_center()
              .child(div().flex_1().text_size(9.5).font_bold().text_color("#a78bfa").child("02 / TIMELINE"))
              .child(div().px(5).py(1).rounded(2).bg("#161226").text_color("#c4b5fd").text_size(9).font_bold().child(`${(w.history ?? []).length}`))
          )
          .children(
            (w.history ?? []).map((h) => {
              const act = (h.action ?? "set").toLowerCase();
              const col = ACTION_COLOR[act] ?? ACTION_COLOR.set;
              return v_flex()
                .p(8)
                .gap(3)
                .rounded(4)
                .border_1()
                .border_color("#151612")
                .bg("#080808")
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(div().text_size(9.2).text_color("#7c7e73").child((h.ts ?? "").slice(5, 16).replace("T", " ")))
                    .child(div().px(5).py(1).rounded(2).bg(col.bg).text_color(col.fg).text_size(8.5).font_bold().child(act.toUpperCase()))
                )
                .child(div().text_size(9.8).text_color("#d4d6c8").child(h.detail ?? ""));
            })
          )
      );

    return v_flex()
      .size_full()
      .bg("#000000")
      .border_l(1)
      .border_color(t.border)
      .child(head)
      .child(
        v_flex()
          .id("fw-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .p(11)
          .child(this.tab === "detail" ? detail : this.tab === "riwayat" ? riwayat : ringkas)
      );
  }
}
