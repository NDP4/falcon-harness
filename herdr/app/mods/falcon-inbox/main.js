import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, exec, checking, run, props, closeOverlay, theme, shared, setShared, notify } from "herdr";

export default class FalconInbox extends View {
  init(_props, cx) {
    this.filter = "semua";
    this.selectedId = props()?.item ?? null;
    this.adding = false;
    this.newText = "";
    this.newUrgent = false;
    this.newNoteOnly = false;
    this.replyText = "";

    this.newInput = InputState.new({ placeholder: "mis. riset materi AI Harness, atau bales PR 12 besok 9" });
    this.newInput.on("change", (_e, cx) => { this.newText = this.newInput.value(); cx.notify(); });
    this.newInput.on("submit", (_e, cx) => this.submitNew(cx));

    this.replyInput = InputState.new({ placeholder: "Tulis ke Falcon soal item ini... (Enter kirim)" });
    this.replyInput.on("change", (_e, cx) => { this.replyText = this.replyInput.value(); cx.notify(); });
    this.replyInput.on("submit", (_e, cx) => this.submitReply(cx));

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

  async submitNew(cx, forceUrgent = false) {
    const title = this.newText.trim();
    if (!title) return;
    const args = ["-I", `${home()}/falcon/scripts/inbox.py`, "add", title];
    if (this.newUrgent || forceUrgent) args.push("--urgent");
    if (this.newNoteOnly) args.push("--note-only");
    this.newText = "";
    this.newInput.set_value("");
    this.adding = false;
    try {
      const res = await exec("python3", args, { timeout: 30000 });
      if (res.code === 0 && res.stdout) {
        const parsed = JSON.parse(res.stdout);
        this.selectedId = parsed?.item?.id ?? null;
        const sent = parsed?.dispatch?.ok || this.newNoteOnly;
        notify({
          title: this.newNoteOnly ? "Catatan disimpan ke Inbox" : sent ? "Inbox dikirim ke Falcon" : "Inbox tersimpan (Falcon belum menerima)",
          body: sent ? title : (parsed?.dispatch?.error || "Pastikan tab Falcon aktif"),
          level: sent ? "success" : "warning",
          timeout: 3000,
        });
      }
    } catch {}
    await this.reload(cx);
  }

  async choose(item, choiceText, cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "choose", item.id, choiceText], { timeout: 30000 });
      let parsed = {};
      try { parsed = JSON.parse(res.stdout || "{}"); } catch {}
      const sent = parsed?.dispatch?.ok;
      notify({
        title: sent ? `Pilihan dikirim ke Falcon (${parsed?.dispatch?.target ?? "ok"})` : "Gagal mengirim pilihan ke Falcon",
        body: sent ? `[${item.id}] ${choiceText}` : (parsed?.dispatch?.error || "Cek tab Falcon"),
        level: sent ? "success" : "error",
        timeout: 3500,
      });
    } catch {}
    await this.reload(cx);
  }

  async submitReply(cx) {
    const items = this.filtered();
    const cur = items.find((i) => i.id === this.selectedId) ?? items[0];
    const msg = this.replyText.trim();
    if (!cur || !msg) return;
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "reply", cur.id, msg], { timeout: 30000 });
      let parsed = {};
      try { parsed = JSON.parse(res.stdout || "{}"); } catch {}
      const sent = parsed?.dispatch?.ok;
      if (sent) {
        this.replyText = "";
        this.replyInput.set_value("");
      }
      notify({
        title: sent ? `Pesan dikirim ke Falcon (${parsed?.dispatch?.target ?? "ok"})` : "Gagal mengirim ke Falcon",
        body: sent ? `[${cur.id}] ${msg}` : (parsed?.dispatch?.error || "Cek tab Falcon"),
        level: sent ? "success" : "error",
        timeout: 3500,
      });
    } catch {}
    await this.reload(cx);
  }

  async markDone(item, cx) {
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "done", item.id]);
      this.selectedId = null;
    } catch {}
    await this.reload(cx);
  }

  async snoozeItem(item, when, cx) {
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "snooze", item.id, when]);
      notify({ title: `Inbox ${item.id} di-snooze`, body: `Sampai ${when}`, level: "info", timeout: 2000 });
    } catch {}
    await this.reload(cx);
  }

  jumpToTracker(trackerName) {
    if (!trackerName) return;
    setShared("falcon.selectedWorker", trackerName);
    run("layout.select", { stack: "panel-body", child: "falcon-worker" });
    run("layout.show", { id: "panel" });
    exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "focus", trackerName]);
    closeOverlay(props().overlay);
  }

  filtered() {
    const all = shared("falcon.data")?.inbox ?? [];
    const open = all.filter((i) => i.status === "open" || i.status === "snoozed");
    if (this.filter === "semua") return open;
    if (this.filter === "urgent") return open.filter((i) => i.urgency === "urgent");
    if (this.filter === "selesai") return all.filter((i) => i.status === "done");
    return open.filter((i) => i.kind === this.filter);
  }

  key(e, cx) {
    if (e.key === "escape") {
      if (this.adding) { this.adding = false; cx.notify(); }
      else closeOverlay(props().overlay);
      cx.stop_propagation();
    }
  }

  render() {
    const t = theme();
    const data = shared("falcon.data");
    const c = data?.counts ?? {};
    const coordName = data?.coordinator?.name ?? "falcon";
    const coordTitle = coordName.charAt(0).toUpperCase() + coordName.slice(1);
    const items = this.filtered();
    const cur = items.find((i) => i.id === this.selectedId) ?? items[0] ?? null;
    const allOpen = (data?.inbox ?? []).filter((i) => i.status === "open" || i.status === "snoozed");

    const topBar = h_flex()
      .h(56)
      .px(16)
      .gap(10)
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
              .child(div().text_size(18).font_bold().text_color("#f1f2ea").child("INBOX"))
              .child(
                div()
                  .text_size(12)
                  .font_semibold()
                  .text_color(allOpen.length > 0 ? "#38e8ff" : "#fb923c")
                  .child(
                    (c.inbox_decision ?? 0) > 0
                      ? "Ada yang perlu diputusin ↗"
                      : allOpen.length > 0
                      ? `${allOpen.length} hal nunggu ditanggapi`
                      : "Inbox bersih. Waktunya ngopi"
                  )
              )
          )
          .child(div().text_size(9.8).text_color("#7c7e73").child(`Semua yang perlu dibalas, direview, diputusin atau dikerjain · tulis di bawah, kirim langsung ke ${coordTitle}`))
      )
      .child(
        v_flex()
          .px(10)
          .py(4)
          .rounded(3)
          .border_1()
          .border_color("#1f211b")
          .bg("#0c0c0c")
          .child(div().text_size(8).text_color("#7c7e73").child("BUKA"))
          .child(div().text_size(13).font_bold().text_color("#f1f2ea").child(`${allOpen.length}`))
      )
      .child(
        v_flex()
          .px(10)
          .py(4)
          .rounded(3)
          .border_1()
          .border_color("#1f211b")
          .bg("#0c0c0c")
          .child(div().text_size(8).text_color("#7c7e73").child("HARI INI"))
          .child(div().text_size(13).font_bold().text_color("#f1f2ea").child(`${c.inbox_today ?? 0}`))
      )
      .child(
        div()
          .id("fi-new-btn")
          .px(12)
          .py(7)
          .rounded(3)
          .bg("#d7ff00")
          .text_color("#000000")
          .text_size(11)
          .font_bold()
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.adding = !this.adding;
            if (this.adding) this.newInput.focus();
            cx.notify();
          })
          .child("+ BARU")
      )
      .child(
        div()
          .id("fi-close")
          .px(10)
          .py(7)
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

    const chips = [
      ["semua", `SEMUA ${allOpen.length}`],
      ["decision", `PUTUSAN ${allOpen.filter((i) => i.kind === "decision").length}`],
      ["todo", `TODO ${allOpen.filter((i) => i.kind === "todo").length}`],
      ["review", `REVIEW ${allOpen.filter((i) => i.kind === "review").length}`],
      ["urgent", `URGENT ${allOpen.filter((i) => i.urgency === "urgent").length}`],
      ["selesai", "SELESAI"],
    ].map(([k, lbl]) => {
      const active = this.filter === k;
      return div()
        .id(`fi-f-${k}`)
        .px(7)
        .py(3)
        .rounded(2)
        .border_1()
        .border_color(active ? "#d7ff00" : "#1f211b")
        .bg(active ? "#d7ff00" : "#0c0c0c")
        .text_color(active ? "#000000" : "#b4b6aa")
        .text_size(9.2)
        .font_bold()
        .cursor_pointer()
        .on_click((_e, cx) => { this.filter = k; cx.notify(); })
        .child(lbl);
    });

    // Centered quick-capture popup card (exact video match t_0748.png)
    const quickCaptureOverlay = v_flex()
      .p(16)
      .gap(10)
      .border_b(1)
      .border_color("#d7ff00")
      .bg("#0a0b06")
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(14).font_bold().text_color("#f1f2ea").child("Catat apa?"))
          .child(div().text_size(10).text_color("#8b8d82").child("masuk Inbox"))
      )
      .child(
        Input.new(this.newInput)
          .h(38)
          .px(11)
          .rounded(3)
          .border_1()
          .border_color("#d7ff00")
          .bg("#000000")
          .text_size(12.5)
          .text_color("#f1f2ea")
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .px(8)
              .py(3)
              .rounded(2)
              .border_1()
              .border_color("#d7ff00")
              .bg("#111408")
              .text_color("#d7ff00")
              .text_size(10)
              .font_bold()
              .child(coordName)
          )
          .child(
            div()
              .id("fi-urg-tog")
              .px(8)
              .py(3)
              .rounded(2)
              .border_1()
              .border_color(this.newUrgent ? "#fb7185" : "#2a2d25")
              .bg(this.newUrgent ? "#3b1520" : "#080808")
              .text_color(this.newUrgent ? "#fb7185" : "#b4b6aa")
              .text_size(10)
              .cursor_pointer()
              .on_click((_e, cx) => { this.newUrgent = !this.newUrgent; cx.notify(); })
              .child(this.newUrgent ? "☑ urgent" : "☐ urgent")
          )
          .child(
            div()
              .id("fi-note-tog")
              .px(8)
              .py(3)
              .rounded(2)
              .border_1()
              .border_color(this.newNoteOnly ? "#38e8ff" : "#2a2d25")
              .bg(this.newNoteOnly ? "#132930" : "#080808")
              .text_color(this.newNoteOnly ? "#38e8ff" : "#b4b6aa")
              .text_size(10)
              .cursor_pointer()
              .on_click((_e, cx) => { this.newNoteOnly = !this.newNoteOnly; cx.notify(); })
              .child(this.newNoteOnly ? `☑ catatan aja (nggak kabari ${coordTitle})` : `☐ catatan aja (nggak kabari ${coordTitle})`)
          )
          .child(div().flex_1())
          .child(
            div()
              .id("fi-cancel-new")
              .px(10)
              .py(5)
              .rounded(3)
              .border_1()
              .border_color("#2a2d25")
              .text_color("#b4b6aa")
              .text_size(10.5)
              .cursor_pointer()
              .on_click((_e, cx) => { this.adding = false; cx.notify(); })
              .child("BATAL")
          )
          .child(
            div()
              .id("fi-save-new")
              .px(12)
              .py(5)
              .rounded(3)
              .bg("#d7ff00")
              .text_color("#000000")
              .text_size(10.5)
              .font_bold()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitNew(cx))
              .child("SIMPAN ↵")
          )
      )
      .child(div().text_size(9.5).text_color("#7c7e73").child("Enter simpan · Esc batal · kata waktu (besok 9, 2j, nanti sore, jumat) otomatis jadi snooze"));

    const listCol = v_flex()
      .w(295)
      .flex_none()
      .h_full()
      .border_r(1)
      .border_color(t.border)
      .bg("#020202")
      .child(h_flex().p(8).gap(4).flex_wrap().border_b(1).border_color(t.border).children(chips))
      .child(
        v_flex()
          .id("fi-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .p(8)
          .gap(6)
          .children(
            items.length > 0
              ? items.map((it) => {
                  const sel = cur?.id === it.id;
                  const kindBg = it.kind === "decision" ? "#d7ff00" : it.kind === "review" ? "#38e8ff" : "#f472b6";
                  return v_flex()
                    .id(`fi-it-${it.id}`)
                    .p(10)
                    .gap(4)
                    .rounded(3)
                    .border_1()
                    .border_color(sel ? "#d7ff00" : "#1f211b")
                    .bg(sel ? "#0f1107" : "#090909")
                    .cursor_pointer()
                    .on_click((_e, cx) => { this.selectedId = it.id; cx.notify(); })
                    .child(
                      h_flex()
                        .gap(6)
                        .child(div().flex_1().text_size(11.5).font_bold().text_color("#f1f2ea").child(it.title))
                        .child(div().text_size(9).text_color("#7c7e73").child(it.age_label ?? ""))
                    )
                    .child(div().truncate().text_size(10).font_medium().text_color("#38e8ff").child(`| ${it.status_note ?? ""}`))
                    .child(div().truncate().text_size(9.3).text_color("#7c7e73").child(`${it.from ?? "boss"} · ${it.source ?? ""}`))
                    .child(
                      h_flex()
                        .gap(4)
                        .pt(1)
                        .child(div().px(5).py(1).rounded(2).bg(kindBg).text_color("#000000").text_size(8.5).font_bold().child((it.kind ?? "todo").toUpperCase()))
                        .when(it.urgency === "urgent", (e) => e.child(div().px(5).py(1).rounded(2).bg("#fb7185").text_color("#000000").text_size(8.5).font_bold().child("URGENT")))
                        .when(Boolean(it.last_sent_label), (e) => e.child(div().px(5).py(1).rounded(2).bg("#1c3323").text_color("#4ade80").text_size(8.5).font_bold().child(`→ ${coordName.toUpperCase()}`)))
                    );
                })
              : [div().p(12).text_size(11).text_color("#7c7e73").child(`Kosong. ${coordTitle} belum naruh apa-apa di sini. Klik + BARU untuk mulai.`)]
          )
      );

    const detailPane = !cur
      ? v_flex().flex_1().items_center().justify_center().bg("#000000").child(div().text_size(13).text_color("#7c7e73").child("Pilih item inbox di kiri, atau klik + BARU."))
      : v_flex()
          .flex_1()
          .min_w(0)
          .h_full()
          .bg("#000000")
          .child(
            v_flex()
              .id("fi-detail")
              .flex_1()
              .min_h(0)
              .overflow_y_scroll()
              .p(18)
              .gap(11)
              .child(
                h_flex()
                  .gap(6)
                  .items_center()
                  .child(
                    div()
                      .px(6)
                      .py(2)
                      .rounded(2)
                      .bg(cur.kind === "decision" ? "#d7ff00" : "#f472b6")
                      .text_color("#000000")
                      .text_size(9)
                      .font_bold()
                      .child((cur.kind ?? "todo").toUpperCase())
                  )
                  .child(div().px(6).py(2).rounded(2).bg("#131410").text_color("#d7ff00").text_size(9).font_bold().child((cur.urgency ?? "normal").toUpperCase()))
                  .child(div().text_size(9.8).text_color("#7c7e73").child(`${cur.id.toUpperCase()} · DIBUAT ${cur.created_label ?? "-"} · UPDATE ${cur.updated_label ?? "-"}`))
              )
              .child(div().text_size(20).font_bold().text_color("#f1f2ea").child(cur.title))
              .child(
                v_flex()
                  .p(10)
                  .gap(3)
                  .rounded(3)
                  .border_1()
                  .border_color("#38e8ff")
                  .bg("#060f12")
                  .child(div().text_size(8.8).font_bold().text_color("#38e8ff").child(`STATUS SEKARANG · ${cur.age_label ?? ""}`))
                  .child(div().text_size(12).font_bold().text_color("#f1f2ea").child(cur.status_note || "Menunggu ditanggapi"))
              )
              .when(Boolean(cur.ask), (el) =>
                el.child(
                  v_flex()
                    .p(12)
                    .gap(3)
                    .rounded(3)
                    .bg("#d7ff00")
                    .child(div().text_size(8.8).font_bold().text_color("#151809").child("YANG DIMINTA"))
                    .child(div().text_size(13).font_bold().text_color("#000000").child(cur.ask))
                )
              )
              .child(
                v_flex()
                  .gap(3)
                  .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("01 / ASAL"))
                  .child(
                    h_flex()
                      .gap(18)
                      .child(v_flex().child(div().text_size(8.5).text_color("#7c7e73").child("DARI")).child(div().text_size(12).font_bold().text_color("#f1f2ea").child(cur.from ?? "boss")))
                      .child(v_flex().child(div().text_size(8.5).text_color("#7c7e73").child("SUMBER")).child(div().text_size(12).font_bold().text_color("#38e8ff").child(cur.source ?? "-")))
                  )
              )
              .when((cur.links ?? []).length > 0, (el) =>
                el.child(
                  v_flex()
                    .gap(5)
                    .child(div().text_size(9.2).font_bold().text_color("#f472b6").child(`02 / LINK (${cur.links.length})`))
                    .children(
                      cur.links.map((lk, idx) =>
                        h_flex()
                          .id(`fi-lk-${idx}`)
                          .p(9)
                          .items_center()
                          .rounded(3)
                          .border_1()
                          .border_color("#1f211b")
                          .bg("#090909")
                          .cursor_pointer()
                          .hover((s) => s.border_color("#d7ff00"))
                          .on_click(() => exec("xdg-open", [lk.url]))
                          .child(
                            v_flex()
                              .flex_1()
                              .min_w(0)
                              .child(div().truncate().text_size(11.5).font_semibold().text_color("#f1f2ea").child(lk.label ?? lk.url))
                              .child(div().truncate().text_size(9.5).text_color("#7c7e73").child(lk.url ?? ""))
                          )
                          .child(div().text_size(10).font_bold().text_color("#d7ff00").child("BUKA ↗"))
                      )
                    )
                )
              )
              .child(
                v_flex()
                  .gap(4)
                  .child(div().text_size(9.2).font_bold().text_color("#f472b6").child(`03 / KONTEKS DARI ${coordName.toUpperCase()}`))
                  .child(
                    div()
                      .p(10)
                      .rounded(3)
                      .border_1()
                      .border_color("#1f211b")
                      .bg("#090909")
                      .text_size(11.2)
                      .text_color("#d4d6c8")
                      .child(cur.context || `Dicatat dari repo ${coordName} (~/falcon). Menunggu atau siap ditindaklanjuti.`)
                  )
              )
              .when((cur.options ?? []).length > 0, (el) =>
                el.child(
                  v_flex()
                    .gap(5)
                    .child(div().text_size(9.2).font_bold().text_color("#f472b6").child(`04 / PILIHAN · KLIK UNTUK KIRIM KE ${coordName.toUpperCase()}`))
                    .children(
                      cur.options.map((opt, idx) => {
                        const isPicked = cur.chosen_option === opt;
                        const isRec = /rekomendasi|recommended/i.test(opt);
                        return h_flex()
                          .id(`fi-opt-${idx}`)
                          .p(10)
                          .gap(8)
                          .items_center()
                          .rounded(3)
                          .border_1()
                          .border_color(isPicked ? "#d7ff00" : isRec ? "#5d681c" : "#2a2d25")
                          .bg(isPicked ? "#d7ff00" : isRec ? "#1a1c12" : "#0b0b0b")
                          .cursor_pointer()
                          .hover((s) => s.border_color("#d7ff00").bg(isPicked ? "#d7ff00" : "#222418"))
                          .on_click((_e, cx) => this.choose(cur, opt, cx))
                          .child(div().size(7).bg(isPicked ? "#000000" : "#d7ff00").rounded(1))
                          .child(div().flex_1().text_size(11.5).font_semibold().text_color(isPicked ? "#000000" : "#f1f2ea").child(opt))
                          .when(isRec && !isPicked, (e) =>
                            e.child(div().px(5).py(1).rounded(2).bg("#2a2f14").text_color("#d7ff00").text_size(8.5).font_bold().child("REKOMENDASI"))
                          )
                          .child(div().text_size(9.5).font_bold().text_color(isPicked ? "#000000" : "#8b8d82").child(isPicked ? "DIPILIH ✓" : "PILIH ▸"));
                      })
                    )
                )
              )
              .when(Boolean(cur.tracker), (el) =>
                el.child(
                  v_flex()
                    .gap(4)
                    .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("05 / TERKAIT"))
                    .child(
                      h_flex().child(
                        div()
                          .id("fi-jump-trk")
                          .px(9)
                          .py(4)
                          .rounded(3)
                          .border_1()
                          .border_color("#2a2d25")
                          .bg("#0c0c0c")
                          .text_size(10.5)
                          .font_bold()
                          .text_color("#f1f2ea")
                          .cursor_pointer()
                          .hover((s) => s.border_color("#d7ff00"))
                          .on_click(() => this.jumpToTracker(cur.tracker))
                          .child(`TRACKER ${cur.tracker} ↗`)
                      )
                    )
                )
              )
              .child(
                v_flex()
                  .gap(4)
                  .child(div().text_size(9.2).font_bold().text_color("#f472b6").child("06 / RIWAYAT"))
                  .children(
                    (cur.history ?? []).map((h) =>
                      h_flex()
                        .gap(10)
                        .child(div().w(78).flex_none().text_size(9.8).text_color("#7c7e73").child((h.ts ?? "").slice(5, 16).replace("T", " ")))
                        .child(div().flex_1().text_size(10.2).text_color("#b4b6aa").child(h.detail ?? ""))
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
                  .items_center()
                  .gap(8)
                  .child(div().text_size(10).font_bold().text_color("#d7ff00").child(`KIRIM KE ${coordName.toUpperCase()} · ${cur.id.toUpperCase()}`))
                  .child(
                    div()
                      .flex_1()
                      .text_size(10)
                      .font_semibold()
                      .text_color(cur.last_sent_label ? "#4ade80" : "#7c7e73")
                      .child(cur.last_sent_label || "belum pernah dikirim")
                  )
                  .child(
                    div()
                      .id("fi-snooze-btn")
                      .px(8)
                      .py(4)
                      .rounded(3)
                      .border_1()
                      .border_color("#facc15")
                      .text_color("#facc15")
                      .text_size(9.5)
                      .font_bold()
                      .cursor_pointer()
                      .on_click((_e, cx) => this.snoozeItem(cur, "2j", cx))
                      .child("◷ 2J")
                  )
                  .child(
                    div()
                      .id("fi-done-btn")
                      .px(9)
                      .py(4)
                      .rounded(3)
                      .border_1()
                      .border_color("#4ade80")
                      .text_color("#4ade80")
                      .text_size(9.8)
                      .font_bold()
                      .cursor_pointer()
                      .on_click((_e, cx) => this.markDone(cur, cx))
                      .child("✓ DONE")
                  )
              )
              .child(
                h_flex()
                  .gap(8)
                  .child(
                    Input.new(this.replyInput)
                      .flex_1()
                      .h(35)
                      .px(10)
                      .rounded(3)
                      .border_1()
                      .border_color("#2a2d25")
                      .bg("#000000")
                      .text_size(12)
                      .text_color("#f1f2ea")
                  )
                  .child(
                    div()
                      .id("fi-reply-send")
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
                      .on_click((_e, cx) => this.submitReply(cx))
                      .child("KIRIM")
                  )
              )
          );

    return v_flex()
      .id("falcon-inbox-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .border_1()
      .border_color("#d7ff00")
      .bg("#000000")
      .child(topBar)
      .when(this.adding, (el) => el.child(quickCaptureOverlay))
      .child(h_flex().flex_1().min_h(0).child(listCol).child(detailPane));
  }
}
