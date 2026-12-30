import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, exec, checking, run, props, closeOverlay, theme, shared, setShared, notify } from "herdr";

export default class FalconPR extends View {
  init(_props, cx) {
    const c = shared("falcon.data")?.counts ?? {};
    this.filter = (c.prs_review ?? 0) > 0 ? "perlu" : "all";
    this.search = "";
    this.autoMin = 5;
    this.lastAutoAt = Date.now();
    this.selectedId = null;
    this.syncing = false;
    this.sending = false;
    this.msg = "";

    this.searchInput = InputState.new({ placeholder: "Cari judul, repo#nomor, author..." });
    this.searchInput.on("change", (_e, cx) => { this.search = this.searchInput.value(); cx.notify(); });

    this.input = InputState.new({ placeholder: "Tulis ke Falcon soal PR ini... (Enter kirim)" });
    this.input.on("change", (_e, cx) => { this.msg = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.sendToFalcon(cx));

    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!checking()) {
      cx.timer.every(15000, (cx) => {
        if (this.autoMin > 0 && Date.now() - this.lastAutoAt >= this.autoMin * 60000) {
          this.lastAutoAt = Date.now();
          this.syncNow(cx, true);
        }
      });
    }
  }

  async syncNow(cx, silent = false) {
    if (this.syncing || checking()) return;
    this.syncing = true;
    cx.notify();
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/github_sync.py`], { timeout: 60000 });
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (res.code === 0 && res.stdout) setShared("falcon.data", JSON.parse(res.stdout));
      if (!silent) notify({ title: "GitHub PR disinkronkan", level: "success", timeout: 1800 });
    } catch {}
    this.syncing = false;
    cx.notify();
  }

  async sendToFalcon(cx) {
    const items = this.filtered();
    const cur = items.find((p) => p.id === this.selectedId) ?? items[0];
    const txt = this.msg.trim();
    if (!cur || !txt || this.sending) return;
    this.sending = true;
    cx.notify();
    try {
      const res = await exec("python3", [
        "-I", `${home()}/falcon/scripts/worker.py`, "send-falcon",
        `[PR ${cur.id}] ${txt}`,
        "--key", `pr:${cur.id}`,
        "--context", `Judul: ${cur.title}`,
        "--context", `Branch: ${cur.head_ref || "?"} -> ${cur.base_ref || "main"} | Mergeable: ${cur.mergeable || "?"}`,
        "--context", `URL: ${cur.url}`,
      ], { timeout: 30000 });
      let parsed = {};
      try { parsed = JSON.parse(res.stdout || "{}"); } catch {}
      if (res.code === 0 && parsed.ok) {
        this.msg = "";
        this.input.set_value("");
        const dash = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
        if (dash.code === 0 && dash.stdout) setShared("falcon.data", JSON.parse(dash.stdout));
        notify({ title: `Terkirim ke Falcon (${parsed.target ?? "ok"})`, body: cur.id, level: "success", timeout: 2500 });
      } else {
        notify({ title: "Gagal mengirim ke Falcon", body: parsed.error || res.stderr || "Pastikan tab Falcon aktif & tidak ada draft", level: "error", timeout: 5000 });
      }
    } catch (e) {
      notify({ title: "Gagal mengirim ke Falcon", body: String(e), level: "error", timeout: 5000 });
    }
    this.sending = false;
    cx.notify();
  }

  jumpToTracker(name) {
    if (!name) return;
    setShared("falcon.selectedWorker", name);
    run("layout.select", { stack: "panel-body", child: "falcon-worker" });
    run("layout.show", { id: "panel" });
    exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "focus", name]);
    closeOverlay(props().overlay);
  }

  filtered() {
    const prs = shared("falcon.data")?.github?.prs ?? [];
    let list;
    switch (this.filter) {
      case "perlu":
        list = prs.filter((p) =>
          p.state === "open" &&
          (typeof p.needs_review === "boolean"
            ? p.needs_review
            : ((p.buckets ?? []).includes("review_requested") && !p.is_draft))
        );
        break;
      case "author": list = prs.filter((p) => p.state === "open" && (p.review_decision === "CHANGES_REQUESTED" || p.mergeable === "CONFLICTING")); break;
      case "stale": list = prs.filter((p) => p.state === "open" && p.stale); break;
      case "info": list = prs.filter((p) => p.state === "open" && p.is_draft); break;
      case "others": list = prs.filter((p) => p.state === "open" && !p.is_mine); break;
      case "mine": list = prs.filter((p) => p.state === "open" && p.is_mine); break;
      case "merged_nr": list = prs.filter((p) => (p.buckets ?? []).includes("merged_no_review")); break;
      default: list = prs.filter((p) => p.state === "open");
    }
    const q = this.search.trim().toLowerCase();
    if (q) {
      list = list.filter((p) =>
        (p.title ?? "").toLowerCase().includes(q) ||
        (p.id ?? "").toLowerCase().includes(q) ||
        (p.author ?? "").toLowerCase().includes(q)
      );
    }
    return list;
  }

  render() {
    const t = theme();
    const data = shared("falcon.data");
    const gh = data?.github ?? {};
    const c = data?.counts ?? {};
    const coordName = data?.coordinator?.name ?? "falcon";
    const items = this.filtered();
    const cur = items.find((p) => p.id === this.selectedId) ?? items[0] ?? null;

    const kpiTile = (lbl, val, col) =>
      v_flex()
        .px(10)
        .py(3)
        .rounded(3)
        .border_1()
        .border_color("#1f211b")
        .bg("#0c0c0c")
        .child(div().text_size(8).text_color("#7c7e73").child(lbl))
        .child(div().text_size(13).font_bold().text_color(col).child(String(val)));

    const topBar = h_flex()
      .h(62)
      .px(16)
      .gap(10)
      .items_center()
      .border_b(2)
      .border_color("#fb923c")
      .bg("#040404")
      .child(
        v_flex()
          .flex_1()
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .child(div().text_size(18).font_bold().text_color("#f1f2ea").child("PR"))
              .child(
                div()
                  .text_size(12)
                  .font_semibold()
                  .text_color(c.prs_review > 0 ? "#d7ff00" : "#fb923c")
                  .child(c.prs_review > 0 ? `${c.prs_review} PR perlu review` : "Nggak ada PR yang nunggu review")
              )
          )
          .child(div().text_size(9.8).text_color("#7c7e73").child(`diperbarui ${gh.synced_label ?? "-"} (${gh.synced_ago ?? "-"} lalu) · akun ${gh.login || "gh"}`))
      )
      .child(kpiTile("PERLU REVIEW", c.prs_review ?? 0, "#f1f2ea"))
      .child(kpiTile("NUNGGU AUTHOR", c.prs_waiting_author ?? 0, "#facc15"))
      .child(kpiTile("PR SAYA", c.prs_mine ?? 0, "#d7ff00"))
      .child(
        v_flex()
          .gap(3)
          .items_end()
          .child(
            h_flex()
              .gap(6)
              .child(
                div()
                  .id("fpr-sync")
                  .px(10)
                  .py(4)
                  .rounded(3)
                  .border_1()
                  .border_color("#38e8ff")
                  .bg("#071216")
                  .text_color("#38e8ff")
                  .text_size(10)
                  .font_bold()
                  .cursor_pointer()
                  .on_click((_e, cx) => this.syncNow(cx))
                  .child(this.syncing ? "MENGAMBIL..." : "↻ REFRESH")
              )
              .child(
                div()
                  .id("fpr-close")
                  .px(10)
                  .py(4)
                  .rounded(3)
                  .border_1()
                  .border_color("#2a2d25")
                  .text_color("#b4b6aa")
                  .text_size(10)
                  .font_bold()
                  .cursor_pointer()
                  .on_click(() => closeOverlay(props().overlay))
                  .child("ESC ×")
              )
          )
          .child(
            h_flex()
              .gap(3)
              .items_center()
              .child(div().text_size(8.5).text_color("#7c7e73").child("AUTO"))
              .children(
                [5, 10, 15, 30, 0].map((m) =>
                  div()
                    .id(`fpr-auto-${m}`)
                    .px(5)
                    .py(1)
                    .rounded(2)
                    .bg(this.autoMin === m ? "#d7ff00" : "#0c0c0c")
                    .text_color(this.autoMin === m ? "#000000" : "#8b8d82")
                    .text_size(8.5)
                    .font_bold()
                    .cursor_pointer()
                    .on_click((_e, cx) => { this.autoMin = m; this.lastAutoAt = Date.now(); cx.notify(); })
                    .child(m === 0 ? "off" : `${m}m`)
                )
              )
          )
      );

    const chips = [
      ["perlu", `PERLU DITINDAK ${c.prs_review ?? 0}`],
      ["author", `NUNGGU AUTHOR ${c.prs_waiting_author ?? 0}`],
      ["stale", `BASI 30+ ${c.prs_stale ?? 0}`],
      ["info", `INFO ${c.prs_info ?? 0}`],
      ["others", `SEMUA ORANG LAIN ${c.prs_others ?? 0}`],
      ["mine", `PR SAYA ${c.prs_mine ?? 0}`],
      ["all", `SEMUA TERBUKA ${c.prs_open ?? 0}`],
      ["merged_nr", `MERGED TANPA REVIEW ${c.prs_merged_no_review ?? 0}`],
    ].map(([k, lbl]) =>
      div()
        .id(`fpr-f-${k}`)
        .px(6)
        .py(3)
        .rounded(2)
        .border_1()
        .border_color(this.filter === k ? "#d7ff00" : "#1f211b")
        .bg(this.filter === k ? "#d7ff00" : "#0c0c0c")
        .text_color(this.filter === k ? "#000000" : "#b4b6aa")
        .text_size(8.8)
        .font_bold()
        .cursor_pointer()
        .on_click((_e, cx) => { this.filter = k; cx.notify(); })
        .child(lbl)
    );

    return v_flex()
      .id("falcon-pr-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .size_full()
      .border_1()
      .border_color("#fb923c")
      .bg("#000000")
      .child(topBar)
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .child(
            v_flex()
              .w(315)
              .flex_none()
              .h_full()
              .border_r(1)
              .border_color(t.border)
              .bg("#020202")
              .child(h_flex().p(8).gap(4).flex_wrap().border_b(1).border_color(t.border).children(chips))
              .child(
                div()
                  .p(8)
                  .border_b(1)
                  .border_color(t.border)
                  .child(Input.new(this.searchInput).h(30).px(8).rounded(3).border_1().border_color("#1f211b").bg("#000000").text_size(11).text_color("#f1f2ea"))
              )
              .child(
                v_flex()
                  .id("fpr-list")
                  .flex_1()
                  .min_h(0)
                  .overflow_y_scroll()
                  .p(8)
                  .gap(6)
                  .children(
                    items.length > 0
                      ? items.map((p) =>
                          v_flex()
                            .id(`fpr-it-${p.id}`)
                            .p(10)
                            .gap(4)
                            .rounded(3)
                            .border_1()
                            .border_color(cur?.id === p.id ? "#d7ff00" : "#1f211b")
                            .bg(cur?.id === p.id ? "#0f1107" : "#090909")
                            .cursor_pointer()
                            .on_click((_e, cx) => { this.selectedId = p.id; cx.notify(); })
                            .child(div().text_size(11.5).font_bold().text_color("#f1f2ea").child(p.title))
                            .child(div().text_size(9.5).text_color("#8b8d82").child(`${p.id} · ${p.author} · ${p.age_days}h`))
                            .child(
                              h_flex()
                                .gap(4)
                                .when(p.mergeable === "CONFLICTING", (e) => e.child(div().px(4).py(1).rounded(2).bg("#3b1520").text_color("#fb7185").text_size(8.5).font_bold().child("CONFLICT")))
                                .when(p.is_draft, (e) => e.child(div().px(4).py(1).rounded(2).bg("#131410").text_color("#b4b6aa").text_size(8.5).font_bold().child("DRAFT")))
                                .when(Boolean(p.linked_tracker), (e) => e.child(div().px(4).py(1).rounded(2).bg("#130f20").text_color("#c4b5fd").text_size(8.5).font_bold().child(`WORKER: ${p.linked_tracker}`)))
                            )
                        )
                      : [div().p(12).text_size(11.5).text_color("#7c7e73").child("Nggak ada PR di filter ini.")]
                  )
              )
          )
          .child(
            !cur
              ? v_flex().flex_1().items_center().justify_center().child(div().text_size(13).text_color("#7c7e73").child("Nggak ada PR di sini. Coba filter lain, atau ↻ REFRESH."))
              : v_flex()
                  .flex_1()
                  .min_w(0)
                  .h_full()
                  .child(
                    v_flex()
                      .id("fpr-det")
                      .flex_1()
                      .min_h(0)
                      .overflow_y_scroll()
                      .p(18)
                      .gap(12)
                      .child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .child(div().px(6).py(2).rounded(2).bg(cur.is_mine ? "#a78bfa" : "#38e8ff").text_color("#000000").text_size(8.8).font_bold().child(cur.is_mine ? "PR SAYA" : "ORANG LAIN"))
                          .when(cur.mergeable === "CONFLICTING", (e) => e.child(div().px(6).py(2).rounded(2).bg("#fb7185").text_color("#000000").text_size(8.8).font_bold().child("CONFLICTING")))
                          .when(cur.is_draft, (e) => e.child(div().px(6).py(2).rounded(2).bg("#141511").text_color("#b4b6aa").text_size(8.8).font_bold().child("DRAFT")))
                          .child(div().text_size(10).font_bold().text_color("#38e8ff").child(cur.id))
                      )
                      .child(div().text_size(20).font_bold().text_color("#f1f2ea").child(cur.title))
                      .child(div().text_size(10.5).text_color("#8b8d82").child(`oleh ${cur.author} · dibuat ${cur.created_label ?? "-"} (${cur.age_days} hari) · +${cur.additions ?? 0} -${cur.deletions ?? 0} (${cur.changed_files ?? 0} file)`))
                      .child(
                        h_flex()
                          .gap(8)
                          .child(v_flex().w(120).p(9).rounded(3).border_1().border_color("#274030").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("UMUR")).child(div().text_size(14).font_bold().text_color("#4ade80").child(`${cur.age_days} hari`)).child(div().text_size(8.8).text_color("#7c7e73").child(`update ${cur.updated_ago ?? "-"} lalu`)))
                          .child(v_flex().flex_1().p(9).rounded(3).border_1().border_color("#1f211b").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("BRANCH")).child(div().truncate().text_size(12).font_bold().text_color("#f1f2ea").child(`${cur.head_ref || "?"} → ${cur.base_ref || "main"}`)).child(div().text_size(8.8).text_color("#7c7e73").child(`mergeable: ${cur.mergeable || "-"}`)))
                          .child(v_flex().w(120).p(9).rounded(3).border_1().border_color("#332c47").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("KOMENTAR · REV")).child(div().text_size(14).font_bold().text_color("#a78bfa").child(`${cur.comments ?? 0} · ${cur.reviews_count ?? 0}`)).child(div().text_size(8.8).text_color("#7c7e73").child(cur.review_decision || "belum review")))
                      )
                      .child(
                        v_flex()
                          .gap(4)
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("01 / LINK"))
                          .child(
                            h_flex()
                              .id("fpr-open")
                              .p(10)
                              .items_center()
                              .rounded(3)
                              .border_1()
                              .border_color("#1f211b")
                              .bg("#090909")
                              .cursor_pointer()
                              .hover((s) => s.border_color("#d7ff00"))
                              .on_click(() => exec("xdg-open", [cur.url]))
                              .child(v_flex().flex_1().child(div().text_size(11.5).font_semibold().text_color("#f1f2ea").child(`${cur.id} di GitHub`)).child(div().text_size(9.5).text_color("#7c7e73").child(cur.url)))
                              .child(div().text_size(10).font_bold().text_color("#d7ff00").child("BUKA ↗"))
                          )
                      )
                      .when(Boolean(cur.linked_tracker || cur.linked_inbox), (el) =>
                        el.child(
                          v_flex()
                            .gap(4)
                            .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("02 / TERKAIT"))
                            .child(
                              h_flex()
                                .gap(6)
                                .when(Boolean(cur.linked_tracker), (e) =>
                                  e.child(
                                    div()
                                      .id("fpr-trk")
                                      .px(9)
                                      .py(4)
                                      .rounded(3)
                                      .border_1()
                                      .border_color("#a78bfa")
                                      .bg("#0c0a14")
                                      .text_size(10)
                                      .font_bold()
                                      .text_color("#c4b5fd")
                                      .cursor_pointer()
                                      .on_click(() => this.jumpToTracker(cur.linked_tracker))
                                      .child(`WORKER ${cur.linked_tracker} ↗`)
                                  )
                                )
                                .when(Boolean(cur.linked_inbox), (e) =>
                                  e.child(div().px(9).py(4).rounded(3).border_1().border_color("#d7ff00").text_size(10).font_bold().text_color("#d7ff00").child(`INBOX ${cur.linked_inbox.toUpperCase()}`))
                                )
                            )
                        )
                      )
                      .child(
                        v_flex()
                          .gap(4)
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("03 / KOMENTAR TERAKHIR"))
                          .child(
                            cur.last_comment
                              ? v_flex()
                                  .p(10)
                                  .gap(3)
                                  .rounded(3)
                                  .border_1()
                                  .border_color("#1f211b")
                                  .bg("#090909")
                                  .child(div().text_size(9.5).font_bold().text_color("#38e8ff").child(`${cur.last_comment.author} · ${cur.last_comment.age} lalu`))
                                  .child(div().text_size(10.5).text_color("#b4b6aa").child(cur.last_comment.body))
                              : div().text_size(10.5).text_color("#7c7e73").child("Belum ada komentar.")
                          )
                      )
                      .child(
                        v_flex()
                          .gap(4)
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("04 / ISI"))
                          .child(div().p(12).rounded(3).border_1().border_color("#1f211b").bg("#090909").text_size(11.3).text_color("#d4d6c8").child(cur.body || "(Tidak ada deskripsi PR)"))
                      )
                  )
                  .child(
                    v_flex()
                      .p(12)
                      .gap(6)
                      .border_t(1)
                      .border_color("#1f211b")
                      .bg("#040404")
                      .child(
                        h_flex()
                          .gap(8)
                          .child(div().text_size(9.8).font_bold().text_color("#d7ff00").child(`KIRIM KE ${coordName.toUpperCase()} · ${cur.id.toUpperCase()}`))
                          .child(
                            div()
                              .text_size(9.8)
                              .font_semibold()
                              .text_color((cur.last_dispatch_label ?? "").includes("✓") ? "#4ade80" : "#7c7e73")
                              .child(cur.last_dispatch_label ?? "belum pernah dikirim")
                          )
                      )
                      .child(
                        h_flex()
                          .gap(8)
                          .child(Input.new(this.input).flex_1().h(35).px(10).rounded(3).border_1().border_color("#2a2d25").bg("#000000").text_size(12).text_color("#f1f2ea"))
                          .child(
                            div()
                              .id("fpr-send")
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
                              .on_click((_e, cx) => this.sendToFalcon(cx))
                              .child(this.sending ? "MENGIRIM..." : `KIRIM KE ${coordName.toUpperCase()}`)
                          )
                      )
                  )
          )
      );
  }
}
