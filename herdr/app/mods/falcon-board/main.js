import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home, exec, checking, run, openOverlay, theme, shared, setShared, notify } from "herdr";

export default class FalconBoard extends View {
  init(_props, cx) {
    this.data = null;
    this.refreshing = false;
    this.ghSyncing = false;
    if (checking()) return;
    this.refresh(cx);
    this.maybeSyncGithub(cx);
    cx.timer.every(6000, (cx) => this.refresh(cx));
    cx.timer.every(60000, (cx) => this.maybeSyncGithub(cx));
  }

  async maybeSyncGithub(cx) {
    if (this.ghSyncing || checking()) return;
    const syncedAt = this.data?.github?.synced_at || shared("falcon.data")?.github?.synced_at || "";
    const ageMs = syncedAt ? (Date.now() - Date.parse(syncedAt)) : Infinity;
    if (Number.isFinite(ageMs) && ageMs < 5 * 60 * 1000) return;
    this.ghSyncing = true;
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/github_sync.py`, "--no-notify", "--quiet"], { timeout: 60000 });
      await this.refresh(cx);
    } catch {}
    this.ghSyncing = false;
  }

  async refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (res.code === 0 && res.stdout) {
        const parsed = JSON.parse(res.stdout);
        this.data = parsed;
        setShared("falcon.data", parsed);
        cx.notify();
      }
    } catch {}
    this.refreshing = false;
  }

  async refreshAll(cx) {
    try {
      await exec("python3", ["-I", `${home()}/falcon/scripts/quota.py`, "--refresh"]);
      await exec("python3", ["-I", `${home()}/falcon/scripts/github_sync.py`, "--no-notify", "--quiet"]);
      await this.refresh(cx);
      notify({ title: "Board diperbarui", level: "info", timeout: 1600 });
    } catch {}
  }

  async unblockWorker(w, cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "unblock", w.name]);
      const out = res.code === 0 ? JSON.parse(res.stdout) : {};
      if (out.unblocked) {
        notify({ title: `Workspace w-${w.name} diizinkan`, level: "success", timeout: 2200 });
      } else if (out.needs_review) {
        notify({ title: `w-${w.name}: baca perintahnya`, body: "Pilih opsi di kartu izin atau tab worker", level: "info", timeout: 4000 });
      }
    } catch {}
    await this.refresh(cx);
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
    await this.refresh(cx);
  }

  async chooseDecision(w, choiceText, cx) {
    try {
      let res;
      if (w.decision_inbox_id) {
        res = await exec("python3", ["-I", `${home()}/falcon/scripts/inbox.py`, "choose", w.decision_inbox_id, choiceText], { timeout: 30000 });
      } else {
        res = await exec("python3", [
          "-I", `${home()}/falcon/scripts/worker.py`, "send-falcon",
          `[Keputusan ${w.name}] pilih: ${choiceText}`,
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
    await this.refresh(cx);
  }

  workerCard(w, isNeeds, cx) {
    const uiSt = w.ui_status ?? w.status ?? "working";
    const cost = Number(w.cost_usd ?? 0);
    const badgeLabel =
      uiSt === "blocked" ? "IZIN" :
      uiSt === "needs_decision" ? "PUTUSAN" :
      uiSt === "working" ? "KERJA" :
      uiSt === "idle" ? "DONE" :
      uiSt.toUpperCase();

    return v_flex()
      .id(`fb-w-${w.name}`)
      .p(10)
      .gap(4)
      .rounded(4)
      .border_1()
      .border_color(uiSt === "blocked" ? "#facc15" : isNeeds ? "#d7ff00" : "#3a3552")
      .bg(isNeeds ? "#0c0e06" : "#08080c")
      .cursor_pointer()
      .hover((s) => s.bg("#12140c"))
      .on_click(() => {
        setShared("falcon.selectedWorker", w.name);
        run("layout.select", { stack: "panel-body", child: "falcon-worker" });
        run("layout.show", { id: "panel" });
        const tabId = w.worker?.herdr_tab;
        if (tabId) run("tab.select", { id: tabId });
      })
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(div().flex_1().truncate().text_size(11.5).font_bold().text_color("#f1f2ea").child(w.name))
          .child(
            div()
              .px(5)
              .py(1)
              .rounded(2)
              .bg(uiSt === "blocked" ? "#facc15" : uiSt === "needs_decision" ? "#d7ff00" : uiSt === "idle" ? "#1c3323" : "#161226")
              .text_color(uiSt === "blocked" || uiSt === "needs_decision" ? "#000000" : uiSt === "idle" ? "#4ade80" : "#c4b5fd")
              .text_size(9)
              .font_bold()
              .child(badgeLabel)
          )
      )
      .child(div().truncate().text_size(10.5).text_color("#a9ab9f").child(w.summary || ""))
      .when(uiSt === "blocked", (el) => {
        const pp = w.permission_prompt;
        if (pp?.kind === "command" && (pp.options ?? []).length > 0) {
          return el.child(
            v_flex()
              .p(7)
              .gap(4)
              .rounded(3)
              .border_1()
              .border_color("#facc15")
              .bg("#121004")
              .child(
                h_flex()
                  .gap(5)
                  .items_center()
                  .child(div().px(4).py(1).rounded(2).bg("#facc15").text_color("#000000").text_size(8.5).font_bold().child("IZIN PERINTAH"))
                  .child(div().flex_1().truncate().text_size(9.8).font_bold().text_color("#fde047").child(pp.command || "-"))
              )
              .when(Boolean(pp.reason), (e) =>
                e.child(div().text_size(9).text_color("#d4d6c8").child(pp.reason))
              )
              .child(
                v_flex()
                  .gap(3)
                  .pt(2)
                  .children(
                    pp.options.map((opt) => {
                      const isDeny = (opt.label || "").toLowerCase().startsWith("no");
                      const isOne = opt.number === 1;
                      return div()
                        .id(`fb-perm-${w.name}-${opt.number}`)
                        .px(6)
                        .py(4)
                        .rounded(3)
                        .border_1()
                        .border_color(isDeny ? "#5c202a" : isOne ? "#d7ff00" : "#2f3329")
                        .bg(isDeny ? "#1f0b10" : isOne ? "#1a1f07" : "#0b0c09")
                        .text_color(isDeny ? "#fda4af" : isOne ? "#d7ff00" : "#f1f2ea")
                        .text_size(9.2)
                        .font_semibold()
                        .cursor_pointer()
                        .hover((s) => s.opacity(0.9))
                        .on_mouse_down("left", (_e, cx2) => cx2.stop_propagation())
                        .on_click((_e, cx2) => { cx2.stop_propagation(); this.choosePermission(w, opt.number, pp.fingerprint, cx2); })
                        .child(`${opt.number}. ${opt.label}`);
                    })
                  )
              )
          );
        }
        return el.child(
          h_flex()
            .p(6)
            .gap(6)
            .items_center()
            .rounded(3)
            .bg("#facc15")
            .child(
              div()
                .flex_1()
                .text_size(10)
                .font_bold()
                .text_color("#000000")
                .child(pp?.kind === "trust" ? "! Menunggu izin akses folder" : "! Menunggu izin di tab worker")
            )
            .child(
              div()
                .id(`fb-unb-${w.name}`)
                .px(7)
                .py(2)
                .rounded(2)
                .bg("#000000")
                .text_color("#facc15")
                .text_size(9)
                .font_bold()
                .cursor_pointer()
                .on_mouse_down("left", (_e, cx2) => cx2.stop_propagation())
                .on_click((_e, cx2) => { cx2.stop_propagation(); this.unblockWorker(w, cx2); })
                .child(pp?.kind === "trust" ? "IZINKAN" : "BUKA TAB")
            )
        );
      })
      .when(Boolean(w.decision), (el) =>
        el.child(
          div()
            .p(6)
            .rounded(3)
            .bg("#d7ff00")
            .text_color("#000000")
            .text_size(10.3)
            .font_bold()
            .child(`? ${w.decision}`)
        )
      )
      .when((w.decision_options ?? []).length > 0 && isNeeds, (el) =>
        el.child(
          v_flex()
            .gap(4)
            .pt(2)
            .children(
              (w.decision_options ?? []).slice(0, 3).map((opt, idx) =>
                h_flex()
                  .id(`fb-opt-${w.name}-${idx}`)
                  .px(7)
                  .py(5)
                  .gap(6)
                  .items_center()
                  .rounded(3)
                  .border_1()
                  .border_color("#464b22")
                  .bg("#15170e")
                  .cursor_pointer()
                  .hover((s) => s.border_color("#d7ff00").bg("#141709"))
                  .on_mouse_down("left", (_e, cx2) => cx2.stop_propagation())
                  .on_click((_e, cx2) => { cx2.stop_propagation(); this.chooseDecision(w, opt, cx2); })
                  .child(div().size(6).flex_none().bg("#d7ff00").rounded(1))
                  .child(div().flex_1().truncate().text_size(9.8).font_semibold().text_color("#f1f2ea").child(opt))
                  .child(div().flex_none().text_size(8.8).font_bold().text_color("#d7ff00").child("PILIH"))
              )
            )
            .when(Boolean(w.decision_inbox_id), (e2) =>
              e2.child(
                div()
                  .id(`fb-open-ib-${w.name}`)
                  .pt(1)
                  .text_size(9)
                  .font_bold()
                  .text_color("#38e8ff")
                  .cursor_pointer()
                  .on_mouse_down("left", (_e, cx2) => cx2.stop_propagation())
                  .on_click((_e, cx2) => {
                    cx2.stop_propagation();
                    openOverlay({ mod: "falcon-inbox", kind: "dialog", width: 0.94, height: 0.9, frame: "none", props: { item: w.decision_inbox_id } });
                  })
                  .child(`buka detail di Inbox ${w.decision_inbox_id.toUpperCase()} ▸`)
              )
            )
        )
      )
      .when(!isNeeds && Boolean(w.next), (el) =>
        el.child(div().truncate().text_size(9.8).text_color("#7c7e73").child(`→ ${w.next}`))
      )
      .child(
        h_flex()
          .items_center()
          .pt(2)
          .child(
            div()
              .px(5)
              .py(1)
              .rounded(2)
              .border_1()
              .border_color(w.phase === "ship" ? "#fb7185" : "#38e8ff")
              .text_color(w.phase === "ship" ? "#fda4af" : "#7dd3fc")
              .text_size(8.8)
              .font_bold()
              .child(w.phase === "ship" ? "RILIS" : "BIKIN")
          )
          .child(div().flex_1())
          .child(
            div()
              .text_size(9.5)
              .font_semibold()
              .text_color(cost > 0 ? "#f472b6" : "#8b8d82")
              .child(cost > 0 ? `≈$${cost.toFixed(2)}` : `${w.engine ?? "agy"} · ${w.age_label ?? "-"}`)
          )
      );
  }

  render() {
    const t = theme();
    const data = shared("falcon.data") ?? this.data;
    const c = data?.counts ?? {};
    const maxW = data?.max_workers ?? 20;
    const board = data?.board ?? { needs_decision: [], working: [] };
    const quotaItems = data?.quota?.items ?? [];
    const stats = data?.stats ?? {};
    const brk = stats.today_breakdown ?? { personal: 0, item_buka: 0, sesi_falcon: 0 };
    const gh = data?.github ?? {};
    const repoIssues = gh.repo_issue_counts ?? [];

    const geminiWeek = quotaItems.find((q) => q.group.includes("Gemini") && q.window.includes("Weekly"));
    const gemini5h = quotaItems.find((q) => q.group.includes("Gemini") && q.window.includes("Five Hour"));

    const segs = [];
    const filled = Math.min(maxW, c.workers_open ?? 0);
    for (let i = 0; i < Math.min(20, maxW); i++) {
      segs.push(div().flex_1().h(6).rounded(1).bg(i < filled ? "#d7ff00" : "#161713"));
    }

    const quotaBar = (label, item, barHex) => {
      const pct = Math.max(0, Math.min(100, item?.remaining_pct ?? 0));
      return v_flex()
        .gap(3)
        .child(
          h_flex()
            .items_center()
            .child(div().flex_1().text_size(9.5).font_bold().text_color("#d4d6c8").child(label))
            .child(div().text_size(9.5).text_color("#8b8d82").child(item ? `${pct}% · ${item.reset_label}` : "-"))
        )
        .child(
          h_flex()
            .h(7)
            .w_full()
            .rounded(2)
            .bg("#12130f")
            .child(div().h_full().w(`${pct}%`).rounded(2).bg(barHex))
        );
    };

    const head = h_flex()
      .h(38)
      .px(12)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(
        v_flex()
          .flex_1()
          .child(div().text_size(11.5).font_bold().text_color(t.foreground).child("BOARD"))
          .child(div().text_size(8.8).text_color(t.dim).child("SEMUA WORKER"))
      )
      .child(
        div()
          .id("fb-refresh")
          .px(7)
          .py(3)
          .rounded(4)
          .border_1()
          .border_color(t.border)
          .text_size(10.5)
          .font_bold()
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refreshAll(cx))
          .child("↻")
      );

    const urgentTotal = (c.workers_decision ?? 0) + (c.izin_live ?? 0);
    const repoLine = repoIssues.length > 0
      ? "ISSUE " + repoIssues.map((r) => `${r.repo.toUpperCase()} ${r.count}`).join(" · ")
      : `SYNC GITHUB ${gh.login || "-"} · PR ${gh.synced_label ?? "-"}`;

    // 4 exact Board cards matching Eko's video
    const workerBox = v_flex()
      .id("fb-m-worker")
      .flex_1()
      .min_w(0)
      .p(10)
      .gap(5)
      .rounded(4)
      .border_1()
      .border_color("#d7ff00")
      .bg("#080808")
      .cursor_pointer()
      .hover((s) => s.bg("#0e1009"))
      .on_click(() => openOverlay({ mod: "falcon-kanban", kind: "dialog", width: 0.95, height: 0.9, frame: "none" }))
      .child(div().text_size(9).font_bold().text_color("#9ca094").child("WORKER"))
      .child(div().text_size(20).font_bold().text_color("#d7ff00").child(`${c.workers_open ?? 0}/${maxW}`))
      .child(h_flex().gap(2).children(segs))
      .child(div().text_size(9.5).text_color("#8b8d82").child(`${c.workers_open ?? 0} item buka`));

    const costBox = v_flex()
      .id("fb-m-cost")
      .flex_1()
      .min_w(0)
      .p(10)
      .gap(3)
      .rounded(4)
      .border_1()
      .border_color("#a78bfa")
      .bg("#080808")
      .cursor_pointer()
      .hover((s) => s.bg("#0c0b12"))
      .on_click(() => openOverlay({ mod: "falcon-stats", kind: "dialog", width: 0.95, height: 0.92, frame: "none" }))
      .child(div().text_size(9).font_bold().text_color("#9ca094").child("BIAYA HARI INI"))
      .child(div().text_size(19).font_bold().text_color("#f472b6").child(`≈$${Number(stats.today_cost ?? 0).toFixed(2)}`))
      .child(
        h_flex().child(div().flex_1().text_size(9).text_color("#8b8d82").child("personal")).child(div().text_size(9).font_bold().text_color("#f1f2ea").child(`$${Number(brk.personal ?? 0).toFixed(2)}`))
      )
      .child(
        h_flex().child(div().flex_1().text_size(9).text_color("#7c7e73").child("item buka")).child(div().text_size(9).text_color("#b4b6aa").child(`$${Number(brk.item_buka ?? 0).toFixed(2)}`))
      )
      .child(
        h_flex().child(div().flex_1().text_size(9).text_color("#7c7e73").child(`sesi ${data?.coordinator?.name ?? "falcon"}`)).child(div().text_size(9).text_color("#b4b6aa").child(`$${Number(brk.sesi_falcon ?? 0).toFixed(2)}`))
      )
      .child(div().text_size(8.5).text_color("#6f7368").child("harga API"));

    const prBox = v_flex()
      .id("fb-m-pr")
      .flex_1()
      .min_w(0)
      .p(10)
      .gap(3)
      .rounded(4)
      .border_1()
      .border_color("#38e8ff")
      .bg("#080808")
      .cursor_pointer()
      .hover((s) => s.bg("#152024"))
      .on_click(() => openOverlay({ mod: "falcon-pr", kind: "dialog", width: 0.94, height: 0.9, frame: "none" }))
      .child(div().text_size(9).font_bold().text_color("#9ca094").child("PR PERLU REVIEW"))
      .child(div().text_size(19).font_bold().text_color("#38e8ff").child(`${c.prs_review ?? 0}`))
      .child(
        div()
          .truncate()
          .text_size(9.3)
          .text_color("#b4b6aa")
          .child(
            (c.prs_review_owner ?? 0) > 0
              ? `langsung ${c.prs_review_direct ?? 0} · repo ${c.prs_review_owner}`
              : `langsung ${c.prs_review_direct ?? c.prs_review ?? 0}`
          )
      )
      .child(div().text_size(9.3).text_color("#7c7e73").child(`nunggu author ${c.prs_waiting_author ?? 0}`))
      .child(div().text_size(9.3).font_semibold().text_color("#38e8ff").child("lihat PR ▸"));

    const issueBox = v_flex()
      .id("fb-m-issue")
      .flex_1()
      .min_w(0)
      .p(10)
      .gap(3)
      .rounded(4)
      .border_1()
      .border_color("#fb923c")
      .bg("#080808")
      .cursor_pointer()
      .hover((s) => s.bg("#211a14"))
      .on_click(() => openOverlay({ mod: "falcon-issue", kind: "dialog", width: 0.94, height: 0.9, frame: "none" }))
      .child(div().text_size(9).font_bold().text_color("#9ca094").child("ISSUE"))
      .child(div().text_size(19).font_bold().text_color("#fb923c").child(`${c.issues_total ?? 0}`))
      .child(div().text_size(9.3).text_color("#b4b6aa").child(`${c.prs_mine ?? 0} PR saya open`))
      .child(
        div()
          .truncate()
          .text_size(9.3)
          .text_color("#7c7e73")
          .child(repoIssues[0] ? `${repoIssues[0].repo} ${repoIssues[0].count}` : `${c.issues_stale ?? 0} basi 30+`)
      );

    return v_flex()
      .size_full()
      .bg("#000000")
      .border_l(1)
      .border_color(t.border)
      .child(head)
      .child(
        v_flex()
          .id("fb-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .p(12)
          .gap(10)
          .child(
            v_flex()
              .p(11)
              .gap(4)
              .rounded(4)
              .border_1()
              .border_color("#1f211b")
              .bg("#080808")
              .child(div().text_size(19).font_bold().text_color("#f1f2ea").child(data?.greeting ?? "Selamat datang"))
              .child(
                div()
                  .id("fb-urgent-link")
                  .text_size(11)
                  .font_semibold()
                  .text_color(urgentTotal > 0 ? "#fb923c" : "#8b8d82")
                  .cursor_pointer()
                  .on_click(() => openOverlay({ mod: "falcon-kanban", kind: "dialog", width: 0.95, height: 0.9, frame: "none" }))
                  .child(
                    urgentTotal > 0
                      ? `${urgentTotal} item perlu dijawab ↗`
                      : "Semua worker siaga · tidak ada putusan menunggu"
                  )
              )
              .child(div().text_size(9.5).text_color("#8b8d82").child("Board worker & tugas"))
              .child(div().truncate().text_size(8.8).text_color("#6f7368").child(repoLine))
              .child(
                h_flex()
                  .pt(5)
                  .child(
                    div()
                      .id("fb-inbox-cta")
                      .px(11)
                      .py(5)
                      .rounded(3)
                      .bg((c.inbox_open ?? 0) > 0 ? "#d7ff00" : "#0f110a")
                      .border_1()
                      .border_color((c.inbox_open ?? 0) > 0 ? "#d7ff00" : "#2a2d25")
                      .text_color((c.inbox_open ?? 0) > 0 ? "#000000" : "#f1f2ea")
                      .text_size(10.5)
                      .font_bold()
                      .cursor_pointer()
                      .hover((s) => s.opacity(0.9))
                      .on_click(() =>
                        openOverlay({ mod: "falcon-inbox", kind: "dialog", width: 0.94, height: 0.9, frame: "none" })
                      )
                      .child(`INBOX ${c.inbox_open ?? 0} ▸`)
                  )
              )
          )
          .child(h_flex().gap(8).child(workerBox).child(costBox))
          .child(h_flex().gap(8).child(prBox).child(issueBox))
          .child(
            v_flex()
              .p(10)
              .gap(7)
              .rounded(4)
              .border_1()
              .border_color("#274030")
              .bg("#060907")
              .child(
                h_flex()
                  .items_center()
                  .child(div().flex_1().text_size(9).font_bold().text_color("#8b8d82").child("BENSIN · KUOTA AGY"))
                  .child(div().text_size(9).text_color("#7c7e73").child(data?.opencode_stats?.ok ? `OC ${data.opencode_stats.sessions} sesi` : ""))
              )
              .child(quotaBar("GEMINI 5 JAM", gemini5h, "#38e8ff"))
              .child(quotaBar("GEMINI 7 HARI", geminiWeek, "#4ade80"))
          )
          .child(
            div()
              .py(5)
              .px(8)
              .rounded(3)
              .bg("#080808")
              .border_1()
              .border_color("#1a1c17")
              .text_size(9)
              .text_color(c.izin_live > 0 ? "#facc15" : "#8b8d82")
              .child(
                `IZIN ${c.izin_live ?? 0} · IZIN HARI INI ${stats.hooks_today ?? 0} · MEDIAN JAWAB ${
                  stats.hooks_median_sec != null ? `${stats.hooks_median_sec}d` : "-"
                } · MINGGU INI ${stats.hooks_total ?? 0} (HOOK)`
              )
          )
          .child(
            v_flex()
              .gap(6)
              .child(
                h_flex()
                  .items_center()
                  .child(div().flex_1().text_size(10).font_bold().text_color("#d7ff00").child("01 / PERLU DIJAWAB"))
                  .child(div().px(5).py(1).rounded(2).bg("#d7ff00").text_color("#000000").text_size(9).font_bold().child(`${board.needs_decision.length}`))
              )
              .children(
                board.needs_decision.length > 0
                  ? board.needs_decision.map((w) => this.workerCard(w, true))
                  : [div().text_size(10.5).text_color("#6f7368").child("Tidak ada keputusan atau izin menunggu.")]
              )
          )
          .child(
            v_flex()
              .gap(6)
              .child(
                h_flex()
                  .items_center()
                  .child(div().flex_1().text_size(10).font_bold().text_color("#a78bfa").child("02 / DIKERJAIN"))
                  .child(div().px(5).py(1).rounded(2).bg("#161226").text_color("#c4b5fd").text_size(9).font_bold().child(`${board.working.length}`))
              )
              .children(
                board.working.length > 0
                  ? board.working.map((w) => this.workerCard(w, false))
                  : [div().text_size(10.5).text_color("#6f7368").child("Belum ada worker sedang berjalan.")]
              )
          )
      );
  }
}
