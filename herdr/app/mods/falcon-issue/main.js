import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, exec, checking, run, props, closeOverlay, theme, shared, setShared, notify } from "herdr";

export default class FalconIssue extends View {
  init(_props, cx) {
    this.filter = "semua";
    this.search = "";
    this.autoMin = 5;
    this.lastAutoAt = Date.now();
    this.selectedId = null;
    this.syncing = false;
    this.sending = false;
    this.msg = "";

    this.searchInput = InputState.new({ placeholder: "Cari judul, repo#nomor, label, orang..." });
    this.searchInput.on("change", (_e, cx) => { this.search = this.searchInput.value(); cx.notify(); });

    this.input = InputState.new({ placeholder: "Tulis ke Falcon soal issue ini... (Enter kirim)" });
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
      if (!silent) notify({ title: "GitHub Issue disinkronkan", level: "success", timeout: 1800 });
    } catch {}
    this.syncing = false;
    cx.notify();
  }

  async sendToFalcon(cx) {
    const items = this.filtered();
    const cur = items.find((i) => i.id === this.selectedId) ?? items[0];
    const txt = this.msg.trim();
    if (!cur || !txt || this.sending) return;
    this.sending = true;
    cx.notify();
    try {
      const res = await exec("python3", [
        "-I", `${home()}/falcon/scripts/worker.py`, "send-falcon",
        `[Issue ${cur.id}] ${txt}`,
        "--key", `issue:${cur.id}`,
        "--context", `Judul: ${cur.title}`,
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
        notify({ title: "Gagal mengirim ke Falcon", body: parsed.error || res.stderr || "Gagal kirim", level: "error", timeout: 5000 });
      }
    } catch (e) {
      notify({ title: "Gagal mengirim ke Falcon", body: String(e), level: "error", timeout: 5000 });
    }
    this.sending = false;
    cx.notify();
  }

  filtered() {
    const issues = shared("falcon.data")?.github?.issues ?? [];
    let list;
    if (this.filter === "assigned") list = issues.filter((i) => (i.buckets ?? []).includes("assigned"));
    else if (this.filter === "authored") list = issues.filter((i) => (i.buckets ?? []).includes("authored"));
    else if (this.filter === "stale") list = issues.filter((i) => i.stale);
    else if (this.filter.startsWith("repo:")) {
      const rp = this.filter.slice(5);
      list = issues.filter((i) => i.repo_short === rp);
    } else list = issues;

    const q = this.search.trim().toLowerCase();
    if (q) {
      list = list.filter((i) =>
        (i.title ?? "").toLowerCase().includes(q) ||
        (i.id ?? "").toLowerCase().includes(q) ||
        (i.labels ?? []).some((l) => l.toLowerCase().includes(q))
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
    const repoGroups = gh.repo_issue_counts ?? [];
    const items = this.filtered();
    const cur = items.find((i) => i.id === this.selectedId) ?? items[0] ?? null;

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
      .border_color("#a78bfa")
      .bg("#040404")
      .child(
        v_flex()
          .flex_1()
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .child(div().text_size(18).font_bold().text_color("#f1f2ea").child("ISSUE"))
              .child(
                div()
                  .text_size(12)
                  .font_semibold()
                  .text_color("#a78bfa")
                  .child(`${c.issues_assigned > 0 ? `${c.issues_assigned} di-assign` : "Nggak ada yang di-assign"} · ${c.issues_authored ?? 0} issue buatan saya`)
              )
          )
          .child(div().text_size(9.8).text_color("#7c7e73").child(`diperbarui ${gh.synced_label ?? "-"} (${gh.synced_ago ?? "-"} lalu) · ${c.issues_total ?? 0} issue terbuka`))
      )
      .child(kpiTile("DI-ASSIGN", c.issues_assigned ?? 0, "#f1f2ea"))
      .child(kpiTile("BUATAN SAYA", c.issues_authored ?? 0, "#f1f2ea"))
      .child(kpiTile("BASI 30+", c.issues_stale ?? 0, "#fb923c"))
      .child(
        v_flex()
          .gap(3)
          .items_end()
          .child(
            h_flex()
              .gap(6)
              .child(
                div()
                  .id("fis-sync")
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
                  .id("fis-close")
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
                    .id(`fis-auto-${m}`)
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

    const chipEntries = [
      ["assigned", `DI-ASSIGN KE SAYA ${c.issues_assigned ?? 0}`],
      ["authored", `BUATAN SAYA ${c.issues_authored ?? 0}`],
      ...repoGroups.slice(0, 3).map((r) => [`repo:${r.repo}`, `${r.repo.toUpperCase()} ${r.count}`]),
      ["stale", `BASI 30+ ${c.issues_stale ?? 0}`],
      ["semua", `SEMUA ${c.issues_total ?? 0}`],
    ];

    const chips = chipEntries.map(([k, lbl]) =>
      div()
        .id(`fis-f-${k}`)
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
      .id("falcon-issue-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .size_full()
      .border_1()
      .border_color("#a78bfa")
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
                  .id("fis-list")
                  .flex_1()
                  .min_h(0)
                  .overflow_y_scroll()
                  .p(8)
                  .gap(6)
                  .children(
                    items.length > 0
                      ? items.map((it) =>
                          v_flex()
                            .id(`fis-it-${it.id}`)
                            .p(10)
                            .gap(4)
                            .rounded(3)
                            .border_1()
                            .border_color(cur?.id === it.id ? "#d7ff00" : "#1f211b")
                            .bg(cur?.id === it.id ? "#0f1107" : "#090909")
                            .cursor_pointer()
                            .on_click((_e, cx) => { this.selectedId = it.id; cx.notify(); })
                            .child(div().text_size(11.5).font_bold().text_color("#f1f2ea").child(it.title))
                            .child(div().text_size(9.5).text_color("#8b8d82").child(`${it.repo_short}#${it.number} · dibuat ${it.age_human ?? "-"} lalu`))
                            .child(
                              h_flex()
                                .gap(4)
                                .flex_wrap()
                                .children((it.labels ?? []).slice(0, 3).map((lb) => div().px(5).py(1).rounded(2).bg("#142b2b").text_color("#2dd4bf").text_size(8.5).font_bold().child(lb)))
                                .when(it.stale, (e) => e.child(div().px(5).py(1).rounded(2).bg("#3a2a12").text_color("#facc15").text_size(8.5).font_bold().child("BASI 30+ HARI")))
                            )
                        )
                      : [div().p(12).text_size(11.5).text_color("#7c7e73").child("Nggak ada issue terbuka di filter ini.")]
                  )
              )
          )
          .child(
            !cur
              ? v_flex().flex_1().items_center().justify_center().child(div().text_size(13).text_color("#7c7e73").child("Nggak ada issue di sini. Klik ↻ REFRESH untuk cek GitHub."))
              : v_flex()
                  .flex_1()
                  .min_w(0)
                  .h_full()
                  .child(
                    v_flex()
                      .id("fis-det")
                      .flex_1()
                      .min_h(0)
                      .overflow_y_scroll()
                      .p(18)
                      .gap(12)
                      .child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .children((cur.labels ?? []).map((lb) => div().px(6).py(2).rounded(2).bg("#2dd4bf").text_color("#000000").text_size(8.8).font_bold().child(lb)))
                          .child(div().text_size(10).font_bold().text_color("#38e8ff").child(cur.id))
                      )
                      .child(div().text_size(20).font_bold().text_color("#f1f2ea").child(cur.title))
                      .child(div().text_size(10.5).text_color("#8b8d82").child(`oleh ${cur.author} · dibuat ${cur.created_label ?? "-"} (${cur.age_human ?? "-"} lalu) · update ${cur.updated_ago ?? "-"} lalu`))
                      .child(
                        h_flex()
                          .gap(8)
                          .child(v_flex().flex_1().p(9).rounded(3).border_1().border_color("#274030").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("UMUR")).child(div().text_size(14).font_bold().text_color("#4ade80").child(cur.age_human ?? `${cur.age_days}h`)).child(div().text_size(8.8).text_color("#7c7e73").child(`update ${cur.updated_ago ?? "-"} lalu`)))
                          .child(v_flex().flex_1().p(9).rounded(3).border_1().border_color("#1f211b").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("ASSIGNEE")).child(div().text_size(13).font_bold().text_color("#f1f2ea").child(`${(cur.assignees ?? []).length}`)).child(div().truncate().text_size(8.8).text_color("#7c7e73").child((cur.assignees ?? []).join(", ") || "belum ada")))
                          .child(v_flex().flex_1().p(9).rounded(3).border_1().border_color("#1f211b").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("MILESTONE")).child(div().text_size(13).font_bold().text_color("#f1f2ea").child(cur.milestone || "—")).child(div().text_size(8.8).text_color("#7c7e73").child(cur.milestone ? "aktif" : "tanpa milestone")))
                          .child(v_flex().flex_1().p(9).rounded(3).border_1().border_color("#332c47").bg("#080808").child(div().text_size(8.5).text_color("#7c7e73").child("KOMENTAR")).child(div().text_size(14).font_bold().text_color("#a78bfa").child(String(cur.comments ?? 0))).child(div().text_size(8.8).text_color("#7c7e73").child("diskusi")))
                      )
                      .child(
                        v_flex()
                          .gap(4)
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("01 / LINK"))
                          .child(
                            h_flex()
                              .id("fis-open")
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
                      .child(
                        v_flex()
                          .gap(4)
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("02 / KOMENTAR TERAKHIR"))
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
                          .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("03 / ISI"))
                          .child(div().p(12).rounded(3).border_1().border_color("#1f211b").bg("#090909").text_size(11.3).text_color("#d4d6c8").child(cur.body || "(Tidak ada deskripsi issue)"))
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
                              .id("fis-send")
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
