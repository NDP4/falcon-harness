"use strict";

const TABS = [
  { id: "board", label: "Board", icon: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" },
  { id: "inbox", label: "Inbox", icon: "M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" },
  { id: "pr", label: "PR", icon: "M18 18m-3 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 6m-3 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0M13 6h3a2 2 0 0 1 2 2v7M6 9v12" },
  { id: "issue", label: "Issue", icon: "M12 12m-9 0a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 8v4M12 16h.01" },
  { id: "kanban", label: "Kanban", icon: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v12h-4z" },
];

const state = {
  tab: "board",
  data: null,
  repos: [],
  authenticated: false,
  inboxFilter: "open",
  prFilter: "perlu",
  prSearch: "",
  issueFilter: "all",
  issueSearch: "",
  quickMsg: "",
  pendingRender: false,
  pollTimer: null,
  refreshing: false,
  deferredInstall: null,
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
    } else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function svgIcon(pathD, size = 18) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", pathD);
  svg.appendChild(p);
  return svg;
}

function toast(msg, kind = "") {
  const root = document.getElementById("toast-root");
  const item = el("div", { class: `toast ${kind}`, text: msg });
  root.appendChild(item);
  setTimeout(() => item.remove(), 3200);
}

async function apiGet(url) {
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (res.status === 401) {
    showAuth();
    throw new Error("unauthorized");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiPost(url, payload = {}) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "falcon-web",
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401 && url !== "/api/auth") {
    showAuth();
    throw new Error("unauthorized");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function showAuth(errMsg = "") {
  state.authenticated = false;
  if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("auth-screen").classList.remove("hidden");
  const errEl = document.getElementById("auth-error");
  if (errMsg) { errEl.textContent = errMsg; errEl.classList.remove("hidden"); }
  else errEl.classList.add("hidden");
}

function showApp() {
  state.authenticated = true;
  document.getElementById("auth-screen").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
  if (!state.pollTimer) {
    state.pollTimer = setInterval(() => {
      if (!document.hidden && state.authenticated) refreshData(true);
    }, 6000);
  }
}

async function refreshData(silent = false) {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const snap = await apiGet("/api/snapshot");
    state.data = snap;
    showApp();
    renderNav();
    renderView();
    if (!silent) toast("Data diperbarui", "ok");
  } catch (e) {
    if (e.message !== "unauthorized" && !silent) toast(e.message, "err");
  } finally {
    state.refreshing = false;
  }
}

function tabBadge(tabId) {
  const c = state.data?.counts || {};
  if (tabId === "inbox") return c.inbox_open > 0 ? { n: c.inbox_open, cls: "" } : null;
  if (tabId === "pr") return c.prs_review > 0 ? { n: c.prs_review, cls: "info" } : null;
  if (tabId === "issue") return c.issues_total > 0 ? { n: c.issues_total, cls: "warn" } : null;
  if (tabId === "kanban") {
    const urg = (c.workers_decision || 0) + (c.izin_live || 0);
    return urg > 0 ? { n: urg, cls: c.izin_live > 0 ? "warn" : "" } : null;
  }
  return null;
}

function renderNav() {
  const c = state.data?.counts || {};
  const coord = state.data?.coordinator || {};
  document.getElementById("rail-coord-meta").textContent = `${coord.name || "falcon"} · ${statusLabel(coord.live_status)}`;
  const activeTab = TABS.find((t) => t.id === state.tab) || TABS[0];
  document.getElementById("topbar-title").textContent = activeTab.label;
  const gh = state.data?.github || {};
  document.getElementById("topbar-sub").textContent =
    `${coord.name || "falcon"} ${statusLabel(coord.live_status)} · ${c.workers_open || 0}/${state.data?.max_workers || 20} worker · sync ${gh.synced_ago || "-"}`;

  const rail = document.getElementById("rail-nav");
  rail.replaceChildren();
  const bnav = document.getElementById("bottom-nav");
  bnav.replaceChildren();

  for (const t of TABS) {
    const b = tabBadge(t.id);
    rail.appendChild(
      el("button", {
        type: "button",
        class: `rail-btn ${state.tab === t.id ? "active" : ""}`,
        onclick: () => switchTab(t.id),
      },
      el("span", { class: "rail-btn-label" }, svgIcon(t.icon, 18), t.label),
      b ? el("span", { class: `tag ${b.cls === "warn" ? "warn" : b.cls === "info" ? "pr" : "lime"}`, text: b.n }) : null)
    );
    bnav.appendChild(
      el("button", {
        type: "button",
        class: `bnav-btn ${state.tab === t.id ? "active" : ""}`,
        onclick: () => switchTab(t.id),
      },
      svgIcon(t.icon, 19),
      el("span", { text: t.label }),
      b ? el("span", { class: `bnav-badge ${b.cls}`, text: b.n }) : null)
    );
  }
}

function statusLabel(st) {
  const map = {
    working: "kerja",
    blocked: "izin",
    needs_decision: "putusan",
    idle: "standby",
    done: "selesai",
    queued: "antre",
    offline: "offline",
  };
  return map[st] || st || "standby";
}

function statusTagClass(st) {
  if (st === "blocked") return "warn";
  if (st === "needs_decision") return "lime";
  if (st === "working") return "work";
  if (st === "idle" || st === "done") return "done";
  if (st === "offline") return "danger";
  return "";
}

function formatUsd(val) {
  const n = Number(val || 0);
  return `≈$${n.toFixed(2)}`;
}

function buildPermissionCard(w) {
  const pp = w.permission_prompt;
  if (!pp) return null;
  if (pp.kind === "command" && (pp.options || []).length > 0) {
    return el("div", { class: "panel blocked" },
      el("div", { class: "card-head" },
        el("span", { class: "tag warn", text: "Izin perintah" }),
        el("span", { class: "card-meta mono", text: `w-${w.name}` })
      ),
      el("div", { class: "cmd-box", text: pp.command || "-" }),
      pp.reason ? el("p", { class: "card-body", text: pp.reason }) : null,
      el("div", { class: "choice-list" },
        pp.options.map((opt) => {
          const isDeny = String(opt.label || "").toLowerCase().startsWith("no");
          const isOne = opt.number === 1;
          return el("button", {
            type: "button",
            class: `choice-btn ${isDeny ? "deny" : isOne ? "rec" : ""}`,
            onclick: async (ev) => {
              ev.stopPropagation();
              ev.currentTarget.disabled = true;
              try {
                await apiPost("/api/worker/unblock", { name: w.name, choice: opt.number, expect: pp.fingerprint });
                toast(`Pilihan ${opt.number} dikirim ke w-${w.name}`, "ok");
                await refreshData(true);
              } catch (e) {
                toast(e.message, "err");
                await refreshData(true);
              }
            },
          }, el("span", { text: `${opt.number}. ${opt.label}` }));
        })
      )
    );
  }
  return el("div", { class: "panel blocked" },
    el("div", { class: "card-head" },
      el("span", { class: "tag warn", text: pp.kind === "trust" ? "Izin akses folder" : "Menunggu izin" }),
      el("span", { class: "card-meta mono", text: `w-${w.name}` })
    ),
    el("p", { class: "card-body", text: pp.reason || "Worker tertahan menunggu konfirmasi izin." }),
    el("button", {
      type: "button",
      class: "btn btn-warn",
      onclick: async (ev) => {
        ev.stopPropagation();
        try {
          const res = await apiPost("/api/worker/unblock", { name: w.name });
          toast(res.unblocked ? `Workspace w-${w.name} diizinkan` : "Buka tab worker di Herdr untuk meninjau", res.unblocked ? "ok" : "");
          await refreshData(true);
        } catch (e) { toast(e.message, "err"); }
      },
    }, pp.kind === "trust" ? "Izinkan folder" : "Cek status izin")
  );
}

function buildDecisionButtons(w) {
  const opts = w.decision_options || [];
  if (!opts.length) return null;
  return el("div", { class: "choice-list" },
    opts.map((opt) => {
      const isRec = String(opt).toLowerCase().includes("rekomendasi");
      return el("button", {
        type: "button",
        class: `choice-btn ${isRec ? "rec" : ""}`,
        onclick: async (ev) => {
          ev.stopPropagation();
          ev.currentTarget.disabled = true;
          try {
            if (w.decision_inbox_id) {
              await apiPost("/api/inbox/choose", { id: w.decision_inbox_id, choice: opt });
            } else {
              await apiPost("/api/falcon/send", {
                message: `[Keputusan ${w.name}] pilih: ${opt}`,
                key: `kanban:${w.name}`,
                context: [`Pertanyaan: ${w.decision || "-"}`],
              });
            }
            toast(`Pilihan dikirim ke Falcon`, "ok");
            await refreshData(true);
          } catch (e) {
            toast(e.message, "err");
          }
        },
      }, el("span", { text: opt }), el("span", { class: "card-meta", text: "Pilih" }));
    })
  );
}

function renderBoard(root) {
  const d = state.data;
  const c = d.counts || {};
  const board = d.board || {};
  const qItems = d.quota?.items || [];
  const g5 = qItems.find((q) => q.group.includes("Gemini") && q.window.includes("Five Hour"));
  const gw = qItems.find((q) => q.group.includes("Gemini") && q.window.includes("Weekly"));

  const metrics = el("div", { class: "metric-grid" },
    el("button", { type: "button", class: "metric-btn", onclick: () => switchTab("kanban") },
      el("span", { class: "metric-label", text: "Worker aktif" }),
      el("span", { class: "metric-val c-lime", text: `${c.workers_open || 0}/${d.max_workers || 20}` }),
      el("span", { class: "metric-sub", text: `${c.workers_decision || 0} perlu dijawab` })
    ),
    el("button", { type: "button", class: "metric-btn", onclick: () => switchTab("kanban") },
      el("span", { class: "metric-label", text: "Biaya hari ini" }),
      el("span", { class: "metric-val c-cost", text: formatUsd(d.stats?.today_cost) }),
      el("span", { class: "metric-sub tabular", text: `Falcon ${formatUsd(d.stats?.today_breakdown?.sesi_falcon)}` })
    ),
    el("button", { type: "button", class: "metric-btn", onclick: () => switchTab("pr") },
      el("span", { class: "metric-label", text: "PR perlu review" }),
      el("span", { class: "metric-val c-pr", text: String(c.prs_review || 0) }),
      el("span", { class: "metric-sub", text: `Langsung ${c.prs_review_direct || 0} · repo ${c.prs_review_owner || 0}` })
    ),
    el("button", { type: "button", class: "metric-btn", onclick: () => switchTab("issue") },
      el("span", { class: "metric-label", text: "Issue terbuka" }),
      el("span", { class: "metric-val c-issue", text: String(c.issues_total || 0) }),
      el("span", { class: "metric-sub", text: `${c.prs_mine || 0} PR saya open` })
    )
  );

  // Quick message to Falcon (preserve draft across re-renders)
  const msgInput = el("input", {
    type: "text",
    value: state.quickMsg,
    placeholder: "Instruksi ke Falcon…",
    oninput: (ev) => { state.quickMsg = ev.target.value; },
  });
  const quickForm = el("form", {
    class: "panel",
    onsubmit: async (ev) => {
      ev.preventDefault();
      const txt = msgInput.value.trim();
      if (!txt) return;
      try {
        await apiPost("/api/falcon/send", { message: txt, key: "web:quick" });
        msgInput.value = "";
        state.quickMsg = "";
        toast("Pesan terkirim ke Falcon", "ok");
      } catch (e) { toast(e.message, "err"); }
    },
  },
  el("div", { class: "section-head" },
    el("h2", { class: "section-title", text: d.greeting || "Selamat datang" }),
    el("button", {
      type: "button",
      class: "btn btn-sm btn-primary",
      onclick: () => switchTab("inbox"),
    }, `Inbox (${c.inbox_open || 0})`)
  ),
  el("div", { class: "composer" },
    msgInput,
    el("button", { type: "submit", class: "btn btn-primary" }, "Kirim")
  ));

  const needsList = board.needs_decision || [];
  const leftSec = el("div", { class: "section" },
    el("div", { class: "section-head" },
      el("h2", { class: "section-title", text: `Perlu dijawab (${needsList.length})` })
    ),
    needsList.length === 0
      ? el("div", { class: "empty-box", text: "Tidak ada keputusan atau izin yang menunggu." })
      : needsList.map((w) => {
          if (w.ui_status === "blocked" && w.permission_prompt) return buildPermissionCard(w);
          return el("div", { class: "panel urgent clickable", onclick: () => openWorkerSheet(w) },
            el("div", { class: "card-head" },
              el("h3", { class: "card-title", text: w.name }),
              el("span", { class: `tag ${statusTagClass(w.ui_status)}`, text: statusLabel(w.ui_status) })
            ),
            w.decision ? el("p", { class: "card-body decision-prompt", text: w.decision }) : null,
            buildDecisionButtons(w),
            el("div", { class: "tag-row" },
              el("span", { class: "tag", text: w.phase === "ship" ? "Rilis" : "Bikin" }),
              el("span", { class: "tag", text: w.engine === "opencode" ? "OC" : "AGY" }),
              el("span", { class: "card-meta mono", text: formatUsd(w.cost_usd) })
            )
          );
        })
  );

  const workList = board.working || [];
  const quotaBlock = el("div", { class: "panel" },
    el("div", { class: "section-head" },
      el("h2", { class: "section-title", text: "Kuota Antigravity" }),
      el("button", {
        type: "button",
        class: "btn btn-sm btn-ghost",
        onclick: async () => {
          try {
            await apiPost("/api/sync", { quota: true });
            await refreshData(true);
            toast("Kuota & GitHub disinkronkan", "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Sinkronkan")
    ),
    g5 ? quotaBar("Gemini 5 jam", g5, false) : el("div", { class: "card-meta", text: "Data kuota belum tersedia." }),
    gw ? quotaBar("Gemini 7 hari", gw, true) : null
  );

  const rightSec = el("div", { class: "stack" },
    quotaBlock,
    el("div", { class: "section" },
      el("h2", { class: "section-title", text: `Worker berjalan (${workList.length})` }),
      workList.length === 0
        ? el("div", { class: "empty-box", text: "Belum ada worker lain yang berjalan." })
        : workList.map((w) =>
            el("button", { type: "button", class: "panel clickable", onclick: () => openWorkerSheet(w) },
              el("div", { class: "card-head" },
                el("span", { class: "card-title", text: w.name }),
                el("span", { class: `tag ${statusTagClass(w.ui_status)}`, text: statusLabel(w.ui_status) })
              ),
              el("p", { class: "card-body", text: w.summary || "-" }),
              el("div", { class: "card-meta", text: `${w.repo_short || "-"} · ${w.next || "-"}` })
            )
          )
    )
  );

  root.append(quickForm, metrics, el("div", { class: "board-cols" }, leftSec, rightSec));
}

function quotaBar(label, item, isWeek) {
  const pct = Math.max(0, Math.min(100, Number(item.remaining_pct || 0)));
  const fill = el("div", { class: `bar-fill ${pct < 20 ? "low" : isWeek ? "week" : ""}` });
  fill.style.width = `${pct}%`;
  return el("div", { class: "quota-item" },
    el("div", { class: "quota-row" },
      el("span", { text: label }),
      el("span", { class: "muted tabular", text: `${pct}% · ${item.reset_label || "-"}` })
    ),
    el("div", { class: "bar-track" }, fill)
  );
}

function renderInbox(root) {
  const items = state.data?.inbox || [];
  const chips = [
    ["open", "Buka"],
    ["decision", "Putusan"],
    ["done", "Selesai"],
  ];
  const filtered = items.filter((it) => {
    if (state.inboxFilter === "done") return it.status === "done";
    if (state.inboxFilter === "decision") return it.status === "open" && (it.kind === "decision" || (it.options || []).length > 0);
    return it.status === "open";
  });

  const head = el("div", { class: "section-head" },
    el("div", { class: "chip-row" },
      chips.map(([k, lbl]) =>
        el("button", {
          type: "button",
          class: `chip ${state.inboxFilter === k ? "active" : ""}`,
          onclick: () => { state.inboxFilter = k; renderView(); },
        }, lbl)
      )
    ),
    el("button", { type: "button", class: "btn btn-sm btn-primary", onclick: () => openInboxAddSheet() }, "+ Baru")
  );

  const list = el("div", { class: "stack" },
    filtered.length === 0
      ? el("div", { class: "empty-box", text: "Tidak ada item Inbox di filter ini." })
      : filtered.map((it) =>
          el("div", { class: `panel clickable ${it.urgency === "urgent" ? "blocked" : it.kind === "decision" && it.status === "open" ? "urgent" : ""}`, onclick: () => openInboxSheet(it) },
            el("div", { class: "card-head" },
              el("h3", { class: "card-title", text: it.title || it.ask || it.id }),
              el("span", { class: `tag ${it.status === "done" ? "done" : it.urgency === "urgent" ? "warn" : "lime"}`, text: it.status === "done" ? "Selesai" : it.kind || "note" })
            ),
            it.ask && it.ask !== it.title ? el("p", { class: "card-body", text: it.ask }) : null,
            it.status === "open" && (it.options || []).length > 0
              ? el("div", { class: "choice-list" },
                  it.options.slice(0, 3).map((opt) =>
                    el("button", {
                      type: "button",
                      class: `choice-btn ${String(opt).toLowerCase().includes("rekomendasi") ? "rec" : ""}`,
                      onclick: async (ev) => {
                        ev.stopPropagation();
                        ev.currentTarget.disabled = true;
                        try {
                          await apiPost("/api/inbox/choose", { id: it.id, choice: opt });
                          toast(`Pilihan dikirim ke Falcon (${it.id})`, "ok");
                          await refreshData(true);
                        } catch (e) { toast(e.message, "err"); }
                      },
                    }, el("span", { text: opt }))
                  )
                )
              : null,
            el("div", { class: "card-meta mono", text: `${it.id} · ${it.tracker || it.source || "-"} · ${it.age_label || "-"}` })
          )
        )
  );

  root.append(head, list);
}

function filterPRList() {
  const prs = state.data?.github?.prs || [];
  let list = prs.filter((p) => {
    if (state.prFilter === "perlu") return p.state === "open" && (typeof p.needs_review === "boolean" ? p.needs_review : (p.buckets || []).includes("review_requested") && !p.is_draft);
    if (state.prFilter === "author") return p.state === "open" && (p.review_decision === "CHANGES_REQUESTED" || p.mergeable === "CONFLICTING");
    if (state.prFilter === "stale") return p.state === "open" && p.stale;
    if (state.prFilter === "info") return p.state === "open" && p.is_draft;
    if (state.prFilter === "others") return p.state === "open" && !p.is_mine;
    if (state.prFilter === "mine") return p.state === "open" && p.is_mine;
    return p.state === "open";
  });
  const q = state.prSearch.trim().toLowerCase();
  if (q) list = list.filter((p) => (`${p.id} ${p.title} ${p.author}`).toLowerCase().includes(q));
  return list;
}

function fillPRCards(container) {
  const list = filterPRList();
  container.replaceChildren(
    ...(list.length === 0
      ? [el("div", { class: "empty-box", text: "Tidak ada PR pada filter ini." })]
      : list.map((p) =>
          el("button", { type: "button", class: "panel clickable", onclick: () => openPRSheet(p) },
            el("div", { class: "card-head" },
              el("span", { class: "card-title", text: p.title }),
              el("span", { class: `tag ${p.is_draft ? "" : p.mergeable === "CONFLICTING" ? "danger" : p.needs_review ? "pr" : "done"}`, text: p.is_draft ? "Draft" : p.mergeable === "CONFLICTING" ? "Konflik" : p.needs_review ? "Review" : "Open" })
            ),
            el("div", { class: "card-meta mono", text: `${p.id} · @${p.author} · +${p.additions || 0} -${p.deletions || 0} · ${p.age_human || "-"}` })
          )
        ))
  );
}

function renderPRs(root) {
  const c = state.data?.counts || {};
  const chips = [
    ["perlu", `Perlu ditindak (${c.prs_review || 0})`],
    ["author", `Nunggu author (${c.prs_waiting_author || 0})`],
    ["stale", `Basi 30+ (${c.prs_stale || 0})`],
    ["info", `Draft (${c.prs_info || 0})`],
    ["others", `Orang lain (${c.prs_others || 0})`],
    ["mine", `PR saya (${c.prs_mine || 0})`],
    ["all", `Semua (${c.prs_open || 0})`],
  ];

  const cards = el("div", { class: "stack" });
  const search = el("input", {
    type: "search",
    value: state.prSearch,
    placeholder: "Cari repo, judul, atau author…",
    oninput: (ev) => { state.prSearch = ev.target.value; fillPRCards(cards); },
  });

  const controls = el("div", { class: "stack" },
    el("div", { class: "chip-row" },
      chips.map(([k, lbl]) =>
        el("button", {
          type: "button",
          class: `chip ${state.prFilter === k ? "active" : ""}`,
          onclick: () => { state.prFilter = k; renderView(true); },
        }, lbl)
      )
    ),
    el("div", { class: "composer" },
      search,
      el("button", {
        type: "button",
        class: "btn btn-ghost",
        onclick: async () => {
          try {
            await apiPost("/api/sync", {});
            await refreshData(true);
            toast("GitHub PR disinkronkan", "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Refresh")
    )
  );

  fillPRCards(cards);
  root.append(controls, cards);
}

function filterIssueList() {
  const issues = state.data?.github?.issues || [];
  let list = issues.filter((it) => {
    if (state.issueFilter === "assigned") return (it.buckets || []).includes("assigned");
    if (state.issueFilter === "authored") return (it.buckets || []).includes("authored");
    return true;
  });
  const q = state.issueSearch.trim().toLowerCase();
  if (q) list = list.filter((it) => (`${it.id} ${it.title} ${it.author}`).toLowerCase().includes(q));
  return list;
}

function fillIssueCards(container) {
  const list = filterIssueList();
  container.replaceChildren(
    ...(list.length === 0
      ? [el("div", { class: "empty-box", text: "Tidak ada issue terbuka saat ini." })]
      : list.map((it) =>
          el("button", { type: "button", class: "panel clickable", onclick: () => openIssueSheet(it) },
            el("div", { class: "card-head" },
              el("span", { class: "card-title", text: it.title }),
              el("span", { class: "tag issue", text: it.repo_short || "Issue" })
            ),
            el("div", { class: "card-meta mono", text: `${it.id} · @${it.author} · ${it.comments || 0} komentar · ${it.age_human || "-"}` })
          )
        ))
  );
}

function renderIssues(root) {
  const chips = [
    ["all", "Semua"],
    ["assigned", "Ditugaskan"],
    ["authored", "Buatan saya"],
  ];
  const cards = el("div", { class: "stack" });
  const search = el("input", {
    type: "search",
    value: state.issueSearch,
    placeholder: "Cari issue…",
    oninput: (ev) => { state.issueSearch = ev.target.value; fillIssueCards(cards); },
  });

  fillIssueCards(cards);
  root.append(
    el("div", { class: "stack" },
      el("div", { class: "chip-row" },
        chips.map(([k, lbl]) =>
          el("button", {
            type: "button",
            class: `chip ${state.issueFilter === k ? "active" : ""}`,
            onclick: () => { state.issueFilter = k; renderView(true); },
          }, lbl)
        )
      ),
      search
    ),
    cards
  );
}

function renderKanban(root) {
  const b = state.data?.board || {};
  const cols = [
    ["Antre", b.queued || [], ""],
    ["Dikerjain", b.working || [], "work"],
    ["Perlu dijawab", b.needs_decision || [], "lime"],
    ["Selesai", (b.done || []).slice(0, 12), "done"],
  ];

  root.appendChild(
    el("div", { class: "kanban-grid" },
      cols.map(([title, items, cls]) =>
        el("section", { class: "section" },
          el("div", { class: "section-head" },
            el("h2", { class: "section-title", text: title }),
            el("span", { class: `tag ${cls}`, text: items.length })
          ),
          items.length === 0
            ? el("div", { class: "empty-box", text: "Kosong" })
            : items.map((w) =>
                el("button", {
                  type: "button",
                  class: `panel clickable ${w.ui_status === "blocked" ? "blocked" : w.ui_status === "needs_decision" ? "urgent" : ""}`,
                  onclick: () => openWorkerSheet(w),
                },
                el("div", { class: "card-head" },
                  el("span", { class: "card-title", text: w.name }),
                  el("span", { class: `tag ${statusTagClass(w.ui_status)}`, text: statusLabel(w.ui_status) })
                ),
                el("p", { class: "card-body", text: w.summary || "-" }),
                el("div", { class: "card-meta mono", text: `${w.engine === "opencode" ? "OC" : "AGY"} · ${formatUsd(w.cost_usd)} · ${w.age_label || "-"}` }))
              )
        )
      )
    )
  );
}

function isEditingInView(root) {
  const act = document.activeElement;
  if (!act || !root.contains(act)) return false;
  return act.tagName === "INPUT" || act.tagName === "TEXTAREA" || act.tagName === "SELECT" || act.isContentEditable;
}

function renderView(force = false) {
  const root = document.getElementById("view-root");
  if (!state.data) return;
  if (!force && isEditingInView(root)) {
    state.pendingRender = true;
    return;
  }
  state.pendingRender = false;
  root.replaceChildren();
  if (state.tab === "board") renderBoard(root);
  else if (state.tab === "inbox") renderInbox(root);
  else if (state.tab === "pr") renderPRs(root);
  else if (state.tab === "issue") renderIssues(root);
  else if (state.tab === "kanban") renderKanban(root);
}

function switchTab(id) {
  state.tab = id;
  renderNav();
  renderView(true);
  document.getElementById("view-root").scrollTop = 0;
  window.scrollTo({ top: 0 });
}

/* Sheet helpers */
function openSheet(title, ...content) {
  document.getElementById("sheet-title").textContent = title;
  const body = document.getElementById("sheet-body");
  body.replaceChildren(...content.flat().filter(Boolean));
  document.getElementById("sheet-backdrop").classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeSheet() {
  document.getElementById("sheet-backdrop").classList.add("hidden");
  document.body.style.overflow = "";
}

function openWorkerSheet(w) {
  const msgInput = el("input", { type: "text", placeholder: "Kirim arahan ke Falcon untuk worker ini…" });
  const recent = (w.recent_messages || []).slice(0, 4);
  const hist = (w.history || []).slice(0, 8);
  openSheet(
    `Worker · ${w.name}`,
    w.ui_status === "blocked" ? buildPermissionCard(w) : null,
    w.decision ? el("div", { class: "panel urgent" },
      el("div", { class: "card-title", text: w.decision }),
      buildDecisionButtons(w)
    ) : null,
    el("div", { class: "kv-list" },
      kvRow("Status", `${statusLabel(w.ui_status)} (${w.hc_status || "-"})`),
      kvRow("Engine", w.engine || "agy"),
      kvRow("Repo", w.repo || "-"),
      kvRow("Branch", w.branch || "-"),
      kvRow("Biaya", `${formatUsd(w.cost_usd)} (${w.context_label || "-"})`),
      kvRow("Aktivitas", w.last_activity_label || "-")
    ),
    w.report ? el("div", { class: "panel" },
      el("h3", { class: "section-title", text: "Laporan terakhir" }),
      el("p", { class: "card-body", text: w.report })
    ) : null,
    el("form", {
      class: "composer",
      onsubmit: async (ev) => {
        ev.preventDefault();
        const txt = msgInput.value.trim();
        if (!txt) return;
        try {
          await apiPost("/api/falcon/send", {
            message: `[Kanban ${w.name}] ${txt}`,
            key: `kanban:${w.name}`,
            context: [`Branch: ${w.branch || "-"}`, `Repo: ${w.repo || "-"}`],
          });
          msgInput.value = "";
          toast("Pesan dikirim ke Falcon", "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    }, msgInput, el("button", { type: "submit", class: "btn btn-primary" }, "Kirim")),
    el("div", { class: "action-row" },
      w.status !== "done" && w.status !== "dropped" ? el("button", {
        type: "button",
        class: "btn btn-done",
        onclick: async () => {
          try {
            await apiPost("/api/worker/action", { name: w.name, action: "done" });
            closeSheet();
            await refreshData(true);
            toast(`${w.name} ditandai selesai`, "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Tandai selesai") : null,
      w.status !== "done" && w.status !== "dropped" ? el("button", {
        type: "button",
        class: "btn btn-danger",
        onclick: async () => {
          try {
            await apiPost("/api/worker/action", { name: w.name, action: "drop" });
            closeSheet();
            await refreshData(true);
            toast(`${w.name} di-drop`, "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Drop") : null
    ),
    recent.length ? el("div", { class: "section" },
      el("h3", { class: "section-title", text: "Percakapan terakhir" }),
      recent.map((m) => el("div", { class: "panel" },
        el("div", { class: "card-meta mono", text: `${m.role} · ${m.ts || ""}` }),
        el("p", { class: "card-body", text: m.text || "" })
      ))
    ) : null,
    hist.length ? el("div", { class: "section" },
      el("h3", { class: "section-title", text: "Riwayat" }),
      hist.map((h) => el("div", { class: "card-meta", text: `${h.ts || h.at || ""} — ${h.msg || h.text || ""}` }))
    ) : null
  );
}

function openInboxSheet(it) {
  const replyInput = el("input", { type: "text", placeholder: "Balas ke Falcon…" });
  openSheet(
    `Inbox · ${it.id}`,
    el("div", { class: "card-title", text: it.title || it.ask || it.id }),
    it.ask ? el("p", { class: "card-body", text: it.ask }) : null,
    it.context ? el("div", { class: "panel" },
      el("h3", { class: "section-title", text: "Konteks" }),
      el("p", { class: "card-body", text: it.context })
    ) : null,
    (it.links || []).length ? el("div", { class: "stack" },
      it.links.map((lk) => el("a", { href: lk.url, target: "_blank", rel: "noopener noreferrer", text: `${lk.label || lk.url}` }))
    ) : null,
    (it.options || []).length ? el("div", { class: "choice-list" },
      it.options.map((opt) =>
        el("button", {
          type: "button",
          class: `choice-btn ${it.chosen === opt ? "picked" : String(opt).toLowerCase().includes("rekomendasi") ? "rec" : ""}`,
          onclick: async () => {
            try {
              await apiPost("/api/inbox/choose", { id: it.id, choice: opt });
              closeSheet();
              await refreshData(true);
              toast(`Pilihan dikirim ke Falcon`, "ok");
            } catch (e) { toast(e.message, "err"); }
          },
        }, el("span", { text: opt }), el("span", { class: "card-meta", text: it.chosen === opt ? "Dipilih" : "Pilih" }))
      )
    ) : null,
    el("form", {
      class: "composer",
      onsubmit: async (ev) => {
        ev.preventDefault();
        const txt = replyInput.value.trim();
        if (!txt) return;
        try {
          await apiPost("/api/inbox/reply", { id: it.id, text: txt });
          replyInput.value = "";
          closeSheet();
          await refreshData(true);
          toast("Balasan dikirim ke Falcon", "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    }, replyInput, el("button", { type: "submit", class: "btn btn-primary" }, "Balas")),
    it.status === "open" ? el("div", { class: "action-row" },
      el("button", {
        type: "button",
        class: "btn btn-ghost",
        onclick: async () => {
          try {
            await apiPost("/api/inbox/snooze", { id: it.id, when: "2j" });
            closeSheet();
            await refreshData(true);
            toast("Ditunda 2 jam", "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Tunda 2 jam"),
      el("button", {
        type: "button",
        class: "btn btn-done",
        onclick: async () => {
          try {
            await apiPost("/api/inbox/done", { id: it.id });
            closeSheet();
            await refreshData(true);
            toast("Ditandai selesai", "ok");
          } catch (e) { toast(e.message, "err"); }
        },
      }, "Tandai selesai")
    ) : null
  );
}

function openInboxAddSheet() {
  const titleIn = el("input", { type: "text", required: true, placeholder: "Tugas, ide, atau pertanyaan…" });
  const kindSel = el("select", {},
    el("option", { value: "note", text: "Catatan" }),
    el("option", { value: "task", text: "Tugas" }),
    el("option", { value: "decision", text: "Putusan" }),
    el("option", { value: "idea", text: "Ide" })
  );
  const snoozeIn = el("input", { type: "text", placeholder: "Opsional: besok 9, 2j, nanti sore" });
  const urgChk = el("input", { type: "checkbox" });
  openSheet(
    "Tambah Inbox baru",
    el("form", {
      class: "stack",
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          await apiPost("/api/inbox/add", {
            title: titleIn.value.trim(),
            kind: kindSel.value,
            snooze: snoozeIn.value.trim(),
            urgent: urgChk.checked,
          });
          closeSheet();
          await refreshData(true);
          toast("Item Inbox ditambahkan", "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    },
    el("label", { class: "field" }, el("span", { text: "Isi" }), titleIn),
    el("label", { class: "field" }, el("span", { text: "Jenis" }), kindSel),
    el("label", { class: "field" }, el("span", { text: "Snooze" }), snoozeIn),
    el("label", { class: "action-row" }, urgChk, el("span", { class: "muted", text: "Tandai mendesak" })),
    el("button", { type: "submit", class: "btn btn-primary btn-block" }, "Simpan"))
  );
}

function openPRSheet(p) {
  const msgIn = el("input", { type: "text", placeholder: "Minta Falcon review / kerjakan PR ini…" });
  openSheet(
    `PR · ${p.repo_short}#${p.number}`,
    el("div", { class: "card-title", text: p.title }),
    el("div", { class: "kv-list" },
      kvRow("Repo", p.repo),
      kvRow("Author", `@${p.author}`),
      kvRow("Branch", `${p.head_ref || "-"} -> ${p.base_ref || "main"}`),
      kvRow("Status", `${p.mergeable || "-"} · ${p.review_decision || "belum direview"}`),
      kvRow("Diff", `+${p.additions || 0} / -${p.deletions || 0} (${p.changed_files || 0} file)`)
    ),
    el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer", class: "btn btn-ghost btn-block" }, "Buka di GitHub"),
    p.last_comment ? el("div", { class: "panel" },
      el("div", { class: "card-meta mono", text: `Komentar terakhir · @${p.last_comment.author} · ${p.last_comment.age}` }),
      el("p", { class: "card-body", text: p.last_comment.body || "" })
    ) : null,
    el("form", {
      class: "composer",
      onsubmit: async (ev) => {
        ev.preventDefault();
        const txt = msgIn.value.trim();
        if (!txt) return;
        try {
          await apiPost("/api/falcon/send", {
            message: `[PR ${p.id}] ${txt}`,
            key: `pr:${p.id}`,
            context: [`Judul: ${p.title}`, `URL: ${p.url}`],
          });
          msgIn.value = "";
          closeSheet();
          toast("PR dikirim ke Falcon", "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    }, msgIn, el("button", { type: "submit", class: "btn btn-primary" }, "Kirim"))
  );
}

function openIssueSheet(it) {
  const msgIn = el("input", { type: "text", placeholder: "Minta Falcon kerjakan issue ini…" });
  openSheet(
    `Issue · ${it.repo_short}#${it.number}`,
    el("div", { class: "card-title", text: it.title }),
    el("div", { class: "kv-list" },
      kvRow("Repo", it.repo),
      kvRow("Author", `@${it.author}`),
      kvRow("Komentar", String(it.comments || 0)),
      kvRow("Umur", it.age_human || "-")
    ),
    el("a", { href: it.url, target: "_blank", rel: "noopener noreferrer", class: "btn btn-ghost btn-block" }, "Buka di GitHub"),
    it.body ? el("div", { class: "panel" }, el("p", { class: "card-body", text: it.body.slice(0, 1200) })) : null,
    el("form", {
      class: "composer",
      onsubmit: async (ev) => {
        ev.preventDefault();
        const txt = msgIn.value.trim();
        if (!txt) return;
        try {
          await apiPost("/api/falcon/send", {
            message: `[Issue ${it.id}] ${txt}`,
            key: `issue:${it.id}`,
            context: [`Judul: ${it.title}`, `URL: ${it.url}`],
          });
          msgIn.value = "";
          closeSheet();
          toast("Issue dikirim ke Falcon", "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    }, msgIn, el("button", { type: "submit", class: "btn btn-primary" }, "Kirim"))
  );
}

async function openSpawnSheet() {
  if (!state.repos.length) {
    try {
      const res = await apiGet("/api/repos");
      state.repos = res.items || [];
    } catch {}
  }
  const nameIn = el("input", { type: "text", required: true, placeholder: "mis. fix-login" });
  const repoSel = el("select", { required: true },
    state.repos.map((r) => el("option", { value: r.path, text: `${r.name} — ${r.path}` }))
  );
  const engineSel = el("select", {},
    el("option", { value: "agy", text: "Antigravity CLI (agy)" }),
    el("option", { value: "opencode", text: "OpenCode" })
  );
  const kindSel = el("select", {},
    el("option", { value: "code", text: "Code" }),
    el("option", { value: "review", text: "Review" }),
    el("option", { value: "docs", text: "Docs" }),
    el("option", { value: "content", text: "Content" })
  );
  const taskIn = el("textarea", { placeholder: "Tugas awal untuk worker (opsional)" });
  const nonGit = el("input", { type: "checkbox" });

  openSheet(
    "Jalankan worker baru",
    el("form", {
      class: "stack",
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          await apiPost("/api/worker/spawn", {
            name: nameIn.value.trim(),
            repo: repoSel.value,
            engine: engineSel.value,
            kind: kindSel.value,
            task: taskIn.value.trim(),
            allow_non_git: nonGit.checked,
          });
          closeSheet();
          await refreshData(true);
          toast(`Worker ${nameIn.value.trim()} dijalankan`, "ok");
        } catch (e) { toast(e.message, "err"); }
      },
    },
    el("label", { class: "field" }, el("span", { text: "Nama worker" }), nameIn),
    el("label", { class: "field" }, el("span", { text: "Repositori" }), repoSel),
    el("label", { class: "field" }, el("span", { text: "Engine" }), engineSel),
    el("label", { class: "field" }, el("span", { text: "Jenis tugas" }), kindSel),
    el("label", { class: "field" }, el("span", { text: "Tugas awal" }), taskIn),
    el("label", { class: "action-row" }, nonGit, el("span", { class: "muted", text: "Izinkan folder non-git (tanpa worktree)" })),
    el("button", { type: "submit", class: "btn btn-primary btn-block" }, "Jalankan worker"))
  );
}

function kvRow(k, v) {
  return el("div", { class: "kv-row" }, el("span", { class: "kv-key", text: k }), el("span", { class: "kv-val mono", text: v }));
}

/* Events & startup */
document.getElementById("btn-refresh").addEventListener("click", () => refreshData(false));
document.getElementById("btn-spawn-rail").addEventListener("click", () => openSpawnSheet());
document.getElementById("btn-spawn-top").addEventListener("click", () => openSpawnSheet());
document.getElementById("sheet-close").addEventListener("click", closeSheet);
document.getElementById("sheet-backdrop").addEventListener("click", (ev) => {
  if (ev.target.id === "sheet-backdrop") closeSheet();
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closeSheet();
});
document.getElementById("btn-logout-rail").addEventListener("click", async () => {
  try { await apiPost("/api/logout"); } catch {}
  showAuth();
});
document.getElementById("auth-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const tok = document.getElementById("auth-token-input").value.trim();
  try {
    await apiPost("/api/auth", { token: tok });
    document.getElementById("auth-token-input").value = "";
    await refreshData(true);
    toast("Berhasil masuk", "ok");
  } catch (e) {
    showAuth(e.message);
  }
});

window.addEventListener("beforeinstallprompt", (ev) => {
  ev.preventDefault();
  state.deferredInstall = ev;
  document.getElementById("btn-install-rail").classList.remove("hidden");
  document.getElementById("btn-install-top").classList.remove("hidden");
});

for (const id of ["btn-install-rail", "btn-install-top"]) {
  document.getElementById(id).addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice.catch(() => {});
    state.deferredInstall = null;
    document.getElementById("btn-install-rail").classList.add("hidden");
    document.getElementById("btn-install-top").classList.add("hidden");
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.authenticated) refreshData(true);
});

document.getElementById("view-root").addEventListener("focusout", () => {
  if (!state.pendingRender) return;
  setTimeout(() => {
    const root = document.getElementById("view-root");
    if (state.pendingRender && !isEditingInView(root)) renderView(true);
  }, 150);
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

refreshData(true);
