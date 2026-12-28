import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home, exec, checking, props, closeOverlay, shared } from "herdr";

function singleBarChart(title, subtitle, series, key, colorHex, heightPx = 88) {
  const maxVal = Math.max(0.01, ...series.map((s) => Number(s[key] ?? 0)));
  return v_flex()
    .flex_1()
    .min_w(0)
    .p(12)
    .gap(8)
    .rounded(4)
    .border_1()
    .border_color(colorHex)
    .bg("#080808")
    .child(
      h_flex()
        .items_center()
        .child(div().flex_1().text_size(11).font_bold().text_color(colorHex).child(title))
        .child(div().text_size(9.3).text_color("#8b8d82").child(subtitle))
    )
    .child(
      h_flex()
        .h(heightPx)
        .gap(5)
        .items_end()
        .children(
          series.map((s) => {
            const v = Number(s[key] ?? 0);
            const h = v > 0 ? Math.max(7, Math.round((v / maxVal) * (heightPx - 18))) : 2;
            return v_flex()
              .flex_1()
              .items_center()
              .justify_end()
              .gap(2)
              .child(div().w_full().h(h).rounded(1).bg(v > 0 ? colorHex : "#141511"))
              .child(div().text_size(8.3).text_color("#7c7e73").child(s.label ?? ""));
          })
        )
    );
}

function dualBarChart(title, subtitle, series, keyA, colA, lblA, keyB, colB, lblB, borderHex, footerEl = null, heightPx = 88) {
  const maxVal = Math.max(1, ...series.map((s) => Math.max(Number(s[keyA] ?? 0), Number(s[keyB] ?? 0))));
  return v_flex()
    .flex_1()
    .min_w(0)
    .p(12)
    .gap(8)
    .rounded(4)
    .border_1()
    .border_color(borderHex)
    .bg("#080808")
    .child(
      h_flex()
        .items_center()
        .gap(8)
        .child(div().flex_1().text_size(11).font_bold().text_color(borderHex).child(title))
        .child(div().text_size(9).text_color(colA).child(`■ ${lblA}`))
        .child(div().text_size(9).text_color(colB).child(`■ ${lblB}`))
        .child(div().text_size(9).text_color("#8b8d82").child(subtitle))
    )
    .child(
      h_flex()
        .h(heightPx)
        .gap(6)
        .items_end()
        .children(
          series.map((s) => {
            const va = Number(s[keyA] ?? 0);
            const vb = Number(s[keyB] ?? 0);
            const ha = va > 0 ? Math.max(6, Math.round((va / maxVal) * (heightPx - 18))) : 2;
            const hb = vb > 0 ? Math.max(6, Math.round((vb / maxVal) * (heightPx - 18))) : 2;
            return v_flex()
              .flex_1()
              .items_center()
              .justify_end()
              .gap(2)
              .child(
                h_flex()
                  .w_full()
                  .gap(2)
                  .items_end()
                  .child(div().flex_1().h(ha).rounded(1).bg(va > 0 ? colA : "#141511"))
                  .child(div().flex_1().h(hb).rounded(1).bg(vb > 0 ? colB : "#141511"))
              )
              .child(div().text_size(8.3).text_color("#7c7e73").child(s.label ?? ""));
          })
        )
    )
    .when(Boolean(footerEl), (el) => el.child(footerEl));
}

function stackedKindsChart(series, totalIn) {
  const maxVal = Math.max(1, ...series.map((s) => (s.kind_code ?? 0) + (s.kind_review ?? 0) + (s.kind_content ?? 0) + (s.kind_other ?? 0)));
  const heightPx = 88;
  return v_flex()
    .flex_1()
    .min_w(0)
    .p(12)
    .gap(8)
    .rounded(4)
    .border_1()
    .border_color("#a78bfa")
    .bg("#080808")
    .child(
      h_flex()
        .items_center()
        .gap(7)
        .child(div().flex_1().text_size(11).font_bold().text_color("#a78bfa").child("■ Kerjaan per jenis"))
        .child(div().text_size(8.8).text_color("#a78bfa").child("■ kode"))
        .child(div().text_size(8.8).text_color("#fb923c").child("■ review"))
        .child(div().text_size(8.8).text_color("#f472b6").child("■ konten"))
        .child(div().text_size(9).text_color("#8b8d82").child(`${totalIn} item`))
    )
    .child(
      h_flex()
        .h(heightPx)
        .gap(5)
        .items_end()
        .children(
          series.map((s) => {
            const c1 = Number(s.kind_code ?? 0);
            const c2 = Number(s.kind_review ?? 0);
            const c3 = Number(s.kind_content ?? 0);
            const c4 = Number(s.kind_other ?? 0);
            const tot = c1 + c2 + c3 + c4;
            const scale = (heightPx - 18) / maxVal;
            return v_flex()
              .flex_1()
              .items_center()
              .justify_end()
              .gap(2)
              .child(
                tot === 0
                  ? div().w_full().h(2).bg("#141511")
                  : v_flex()
                      .w_full()
                      .when(c4 > 0, (e) => e.child(div().w_full().h(Math.max(4, Math.round(c4 * scale))).bg("#9ca094")))
                      .when(c3 > 0, (e) => e.child(div().w_full().h(Math.max(4, Math.round(c3 * scale))).bg("#f472b6")))
                      .when(c2 > 0, (e) => e.child(div().w_full().h(Math.max(4, Math.round(c2 * scale))).bg("#fb923c")))
                      .when(c1 > 0, (e) => e.child(div().w_full().h(Math.max(4, Math.round(c1 * scale))).bg("#818cf8")))
              )
              .child(div().text_size(8.3).text_color("#7c7e73").child(s.label ?? ""));
          })
        )
    );
}

function rankCard(title, colorHex, rows, emptyText) {
  return v_flex()
    .flex_1()
    .min_w(0)
    .p(11)
    .gap(6)
    .rounded(4)
    .border_1()
    .border_color(colorHex)
    .bg("#080808")
    .child(div().text_size(10.5).font_bold().text_color(colorHex).child(title))
    .children(
      rows.length > 0
        ? rows.map(([a, b, c], idx) =>
            h_flex()
              .gap(6)
              .items_center()
              .child(div().w(14).text_size(9.5).text_color("#7c7e73").child(`${idx + 1}`))
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .child(div().truncate().text_size(10.5).font_bold().text_color("#f1f2ea").child(a))
                  .when(Boolean(b), (el) => el.child(div().truncate().text_size(9).text_color("#7c7e73").child(b)))
              )
              .child(div().text_size(10.5).font_bold().text_color(colorHex).child(c))
          )
        : [div().text_size(10).text_color("#6f7368").child(emptyText)]
    );
}

export default class FalconStats extends View {
  init(_props, cx) {
    this.days = 7;
    this.snap = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!checking()) this.load(cx);
  }

  async load(cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`, "--days", String(this.days)]);
      if (res.code === 0 && res.stdout) {
        this.snap = JSON.parse(res.stdout);
        cx.notify();
      }
    } catch {}
  }

  render() {
    const data = this.snap ?? shared("falcon.data") ?? {};
    const st = data.stats ?? { series: [], top_cost: [], oldest_open: [], stale_prs: [], top_repos: [] };
    const c = data.counts ?? {};
    const coordName = data?.coordinator?.name ?? "falcon";
    const coordTitle = coordName.charAt(0).toUpperCase() + coordName.slice(1);
    const series = st.series ?? [];

    const kpi = (title, big, sub, sparkKey, colorHex) => {
      const sparkMax = Math.max(0.01, ...series.map((s) => Number(s[sparkKey] ?? 0)));
      return v_flex()
        .flex_1()
        .min_w(0)
        .p(11)
        .gap(4)
        .rounded(4)
        .border_1()
        .border_color(colorHex)
        .bg("#080808")
        .child(div().text_size(8.8).font_bold().text_color("#9ca094").child(title))
        .child(div().text_size(21).font_bold().text_color(colorHex).child(big))
        .child(div().truncate().text_size(9.3).text_color("#8b8d82").child(sub))
        .child(
          h_flex()
            .h(16)
            .pt(2)
            .gap(2)
            .items_end()
            .children(
              series.slice(-7).map((s) => {
                const v = Number(s[sparkKey] ?? 0);
                const h = v > 0 ? Math.max(3, Math.round((v / sparkMax) * 14)) : 2;
                return div().flex_1().h(h).rounded(1).bg(v > 0 ? colorHex : "#141511");
              })
            )
        );
    };

    const header = h_flex()
      .h(56)
      .px(16)
      .gap(10)
      .items_center()
      .border_b(2)
      .border_color("#f472b6")
      .bg("#040404")
      .child(
        v_flex()
          .flex_1()
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .child(div().text_size(18).font_bold().text_color("#f1f2ea").child("RINGKASAN"))
              .child(div().text_size(11.5).text_color("#38e8ff").child(st.range_label ?? ""))
          )
          .child(div().text_size(9.5).text_color("#7c7e73").child(`dihitung ${st.computed_clock ?? "-"} · data ${coordTitle} · biaya = setara harga API, bukan tagihan`))
      )
      .children(
        [7, 14, 30].map((d) =>
          div()
            .id(`fst-d-${d}`)
            .px(10)
            .py(5)
            .rounded(3)
            .border_1()
            .border_color(this.days === d ? "#d7ff00" : "#2a2d25")
            .bg(this.days === d ? "#d7ff00" : "#0c0c0c")
            .text_color(this.days === d ? "#000000" : "#b4b6aa")
            .text_size(10)
            .font_bold()
            .cursor_pointer()
            .on_click((_e, cx) => { this.days = d; this.load(cx); })
            .child(`${d} HARI`)
        )
      )
      .child(
        div()
          .id("fst-refresh")
          .px(10)
          .py(5)
          .rounded(3)
          .border_1()
          .border_color("#2a2d25")
          .text_color("#f1f2ea")
          .text_size(10)
          .font_bold()
          .cursor_pointer()
          .on_click((_e, cx) => this.load(cx))
          .child("↻ REFRESH")
      )
      .child(
        div()
          .id("fst-close")
          .px(10)
          .py(5)
          .rounded(3)
          .border_1()
          .border_color("#2a2d25")
          .text_color("#b4b6aa")
          .text_size(10)
          .font_bold()
          .cursor_pointer()
          .on_click(() => closeOverlay(props().overlay))
          .child("ESC ×")
      );

    const inboxFooter = h_flex()
      .gap(6)
      .items_center()
      .pt(2)
      .child(div().text_size(8.8).text_color("#7c7e73").child("URGENSI"))
      .child(div().px(5).py(1).rounded(2).bg("#131410").text_color("#f1f2ea").text_size(8.5).font_bold().child(`normal ${st.inbox_urgency?.normal ?? 0}`))
      .child(div().px(5).py(1).rounded(2).bg("#3a2a12").text_color("#facc15").text_size(8.5).font_bold().child(`today ${st.inbox_urgency?.today ?? 0}`))
      .child(div().px(5).py(1).rounded(2).bg("#3b1520").text_color("#fb7185").text_size(8.5).font_bold().child(`urgent ${st.inbox_urgency?.urgent ?? 0}`));

    return v_flex()
      .id("falcon-stats-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .size_full()
      .border_1()
      .border_color("#f472b6")
      .bg("#000000")
      .child(header)
      .child(
        v_flex()
          .id("fst-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scroll()
          .p(14)
          .gap(11)
          .child(
            v_flex()
              .gap(8)
              .child(
                h_flex()
                  .gap(8)
                  .child(kpi("BIAYA AGY / OC", `$${Number(st.total_cost ?? 0).toFixed(2)}`, `personal $${Number(st.total_cost ?? 0).toFixed(2)} · rata $${Number(st.avg_cost_per_day ?? 0).toFixed(2)}/h`, "cost", "#f472b6"))
                  .child(kpi("ITEM SELESAI", `${st.items_done ?? 0}`, `${st.items_in ?? 0} masuk · ${st.items_dropped ?? 0} batal · med ${st.items_median_min ?? "-"}m`, "items_done", "#d7ff00"))
                  .child(kpi("WORKER DIJALANKAN", `${st.workers_run ?? 0}`, `${st.workers_open ?? 0} item masih buka`, "items_in", "#a78bfa"))
              )
              .child(
                h_flex()
                  .gap(8)
                  .child(kpi("IZIN WORKER", `${st.hooks_total ?? 0}`, `izin aktif ${c.izin_live ?? 0} · hari ini ${st.hooks_today ?? 0}`, "hooks", "#fb923c"))
                  .child(kpi("INBOX MASUK / SELESAI", `${st.inbox_in ?? 0} / ${st.inbox_done ?? 0}`, `${c.inbox_open ?? 0} buka · median ${st.inbox_median_min ?? "-"} mnt`, "inbox_in", "#38e8ff"))
                  .child(kpi("PR PERLU REVIEW", `${c.prs_review ?? 0} · ${c.prs_waiting_author ?? 0}`, `langsung · nunggu author (${c.prs_open ?? 0} open)`, "health_ok", "#b4b6aa"))
              )
          )
          .child(
            h_flex()
              .gap(10)
              .child(singleBarChart("■ Biaya per hari", `maks $${Number(st.max_cost_per_day ?? 0).toFixed(2)}/h · total $${Number(st.total_cost ?? 0).toFixed(2)}`, series, "cost", "#f472b6", 92))
              .child(dualBarChart("■ Item masuk vs selesai", `${st.items_in ?? 0} masuk · ${st.items_done ?? 0} selesai`, series, "items_in", "#818cf8", "masuk", "items_done", "#d7ff00", "selesai", "#d7ff00", null, 92))
          )
          .child(
            h_flex()
              .gap(10)
              .child(dualBarChart("■ Inbox", `${st.inbox_in ?? 0} masuk · ${st.inbox_done ?? 0} selesai`, series, "inbox_in", "#38e8ff", "masuk", "inbox_done", "#4ade80", "selesai", "#38e8ff", inboxFooter, 84))
              .child(stackedKindsChart(series, st.items_in ?? 0))
          )
          .child(
            h_flex()
              .gap(10)
              .child(singleBarChart("■ Izin per hari", `${st.hooks_total ?? 0} kali`, series, "hooks", "#fb923c", 80))
              .child(dualBarChart("■ Lampu Sehat", "cek runtime per hari", series, "health_ok", "#4ade80", "sehat", "health_fail", "#fb7185", "sakit", "#4ade80", null, 80))
          )
          .child(
            h_flex()
              .gap(10)
              .child(rankCard("■ Item termahal", "#f472b6", (st.top_cost ?? []).map((x) => [x.name, x.summary, `$${x.cost.toFixed(2)}`]), "Belum ada data biaya"))
              .child(rankCard("■ Paling lama terbuka", "#a78bfa", (st.oldest_open ?? []).map((x) => [x.name, x.summary, x.age]), "Tidak ada item terbuka"))
              .child(rankCard("■ PR nunggu review terlama", "#38e8ff", (st.stale_prs ?? []).map((x) => [x.id, x.title, `${x.age_days}h`]), "Nggak ada PR yang nunggu"))
              .child(rankCard("■ Repo tersibuk", "#fb923c", (st.top_repos ?? []).map((x) => [x.name, `biaya $${x.cost.toFixed(2)}`, `$${x.cost.toFixed(2)}`]), "Belum ada aktivitas repo"))
          )
      );
  }
}
