import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, exec, checking, props, closeOverlay, setShared, notify } from "herdr";

export default class FalconSpawn extends View {
  init(_props, cx) {
    this.repos = [];
    this.name = "";
    this.repoPath = `${home()}/falcon`;
    this.engine = "agy";
    this.kind = "code";
    this.task = "";
    this.busy = false;
    this.err = "";

    this.nameInput = InputState.new({ placeholder: "contoh: erteku-backend" });
    this.nameInput.on("change", (_e, cx) => { this.name = this.nameInput.value(); cx.notify(); });
    this.nameInput.on("submit", (_e, cx) => { if (!this.busy) this.spawn(cx); });

    this.repoInput = InputState.new({ value: this.repoPath, placeholder: "/path/ke/repo" });
    this.repoInput.on("change", (_e, cx) => { this.repoPath = this.repoInput.value(); cx.notify(); });

    this.taskInput = InputState.new({ placeholder: "opsional: tugas awal untuk worker" });
    this.taskInput.on("change", (_e, cx) => { this.task = this.taskInput.value(); cx.notify(); });
    this.taskInput.on("submit", (_e, cx) => { if (!this.busy) this.spawn(cx); });

    this.handle = cx.focus_handle();
    this.nameInput.focus();
    if (!checking()) this.discover(cx);
  }

  async discover(cx) {
    try {
      const res = await exec("python3", ["-I", `${home()}/falcon/scripts/worker.py`, "discover-repos"]);
      if (res.code === 0 && res.stdout) {
        this.repos = JSON.parse(res.stdout);
        cx.notify();
      }
    } catch {}
  }

  async spawn(cx) {
    const nm = this.name.trim();
    const rp = this.repoPath.trim();
    if (!nm || !rp) {
      this.err = "Nama worker dan folder repo wajib diisi.";
      cx.notify();
      return;
    }
    this.busy = true;
    this.err = "";
    cx.notify();
    const args = ["-I", `${home()}/falcon/scripts/worker.py`, "spawn", nm, "--repo", rp, "--engine", this.engine, "--kind", this.kind];
    if (this.task.trim()) args.push("--task", this.task.trim());
    try {
      const res = await exec("python3", args, { timeout: 60000 });
      if (res.code !== 0) {
        this.err = res.stderr || res.stdout || "Gagal menjalankan worker.";
        this.busy = false;
        cx.notify();
        return;
      }
      const dash = await exec("python3", ["-I", `${home()}/falcon/scripts/dashboard_data.py`]);
      if (dash.code === 0 && dash.stdout) setShared("falcon.data", JSON.parse(dash.stdout));
      setShared("falcon.selectedWorker", nm);
      notify({ title: `Worker ${nm} berjalan`, body: `${this.engine} · ${rp}`, level: "success", timeout: 3000 });
      closeOverlay(props().overlay);
    } catch (e) {
      this.err = String(e);
      this.busy = false;
      cx.notify();
    }
  }

  render() {
    const label = (txt) => div().pt(8).pb(3).text_size(10).font_bold().text_color("#a9ab9f").child(txt);

    return v_flex()
      .id("falcon-spawn-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); } })
      .size_full()
      .p(18)
      .gap(6)
      .bg("#040404")
      .border_1()
      .border_color("#d7ff00")
      .child(
        h_flex()
          .items_center()
          .pb(6)
          .border_b(1)
          .border_color("#1f211b")
          .child(div().flex_1().text_size(15).font_bold().text_color("#d7ff00").child("+ JALANKAN WORKER BARU"))
          .child(div().text_size(10).text_color("#7c7e73").child("Esc"))
      )
      .child(label("NAMA WORKER"))
      .child(Input.new(this.nameInput).h(34).px(10).rounded(4).border_1().border_color("#2a2d25").bg("#000000").text_size(12).text_color("#f1f2ea"))
      .child(label("ENGINE"))
      .child(
        h_flex()
          .gap(8)
          .children(
            [
              ["agy", "Antigravity CLI (agy)", "#d7ff00"],
              ["opencode", "OpenCode", "#38e8ff"],
            ].map(([k, lbl, col]) =>
              div()
                .id(`fsp-e-${k}`)
                .flex_1()
                .py(7)
                .rounded(4)
                .border_1()
                .border_color(this.engine === k ? col : "#1f211b")
                .bg(this.engine === k ? "#0f1108" : "#090909")
                .flex()
                .items_center()
                .justify_center()
                .text_size(11.5)
                .font_bold()
                .text_color(this.engine === k ? col : "#8b8d82")
                .cursor_pointer()
                .on_click((_e, cx) => { this.engine = k; cx.notify(); })
                .child(lbl)
            )
          )
      )
      .child(label("JENIS TUGAS"))
      .child(
        h_flex()
          .gap(5)
          .children(
            ["code", "review", "content", "docs", "video"].map((k) =>
              div()
                .id(`fsp-k-${k}`)
                .px(8)
                .py(4)
                .rounded(3)
                .border_1()
                .border_color(this.kind === k ? "#d7ff00" : "#1f211b")
                .bg(this.kind === k ? "#d7ff00" : "#090909")
                .text_color(this.kind === k ? "#000000" : "#b4b6aa")
                .text_size(9.5)
                .font_bold()
                .cursor_pointer()
                .on_click((_e, cx) => { this.kind = k; cx.notify(); })
                .child(k.toUpperCase())
            )
          )
      )
      .child(label("REPO FOLDER (git worktree otomatis)"))
      .child(Input.new(this.repoInput).h(34).px(10).rounded(4).border_1().border_color("#2a2d25").bg("#000000").text_size(11.5).text_color("#f1f2ea"))
      .when(this.repos.length > 0, (el) =>
        el.child(
          h_flex()
            .gap(4)
            .flex_wrap()
            .pt(3)
            .children(
              this.repos.slice(0, 8).map((r) =>
                div()
                  .id(`fsp-r-${r.name}`)
                  .px(7)
                  .py(2)
                  .rounded(3)
                  .border_1()
                  .border_color(this.repoPath === r.path ? "#38e8ff" : "#1f211b")
                  .bg("#0c0c0c")
                  .text_size(9.5)
                  .text_color(this.repoPath === r.path ? "#38e8ff" : "#a9ab9f")
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    this.repoPath = r.path;
                    this.repoInput.set_value(r.path);
                    cx.notify();
                  })
                  .child(r.name)
              )
            )
        )
      )
      .child(label("TUGAS AWAL (OPSIONAL)"))
      .child(Input.new(this.taskInput).h(34).px(10).rounded(4).border_1().border_color("#2a2d25").bg("#000000").text_size(11.5).text_color("#f1f2ea"))
      .when(Boolean(this.err), (el) => el.child(div().pt(6).text_size(10.5).text_color("#fb7185").child(this.err)))
      .child(div().flex_1())
      .child(
        h_flex()
          .gap(8)
          .justify_end()
          .child(
            div()
              .id("fsp-cancel")
              .px(12)
              .py(7)
              .rounded(4)
              .border_1()
              .border_color("#2a2d25")
              .text_color("#b4b6aa")
              .text_size(11)
              .font_bold()
              .cursor_pointer()
              .on_click(() => closeOverlay(props().overlay))
              .child("BATAL")
          )
          .child(
            div()
              .id("fsp-go")
              .px(14)
              .py(7)
              .rounded(4)
              .bg("#d7ff00")
              .text_color("#000000")
              .text_size(11)
              .font_bold()
              .cursor_pointer()
              .on_click((_e, cx) => { if (!this.busy) this.spawn(cx); })
              .child(this.busy ? "MENJALANKAN..." : "JALANKAN WORKER")
          )
      );
  }
}
