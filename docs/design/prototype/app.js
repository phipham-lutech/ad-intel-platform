"use strict";

const P = window.PROTO;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const money = (v, d = 0) =>
  v == null ? pending() : "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const int = (v) => (v == null ? pending() : v.toLocaleString("en-US"));
const pct = (v, d = 1) => (v == null ? pending() : `${(v * 100).toFixed(d)}%`);
const pending = () => `<span class="pending" data-tip="Pending · Adjust chưa trả số liệu" tabindex="0">—</span>`;

const ICONS = {
  overview: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  campaigns: '<path d="M3 3v18h18"/><path d="m7 14 4-4 4 4 5-6"/>',
  creatives: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  insights: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  health: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  filter: '<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>',
  columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  minus: '<path d="M5 12h14"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const icon = (n, size = 16) =>
  `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

const LABEL_VI = { winner: "winner", candidate: "candidate", learning: "learning", fatigued: "fatigued", underperform: "underperform" };
const labelBadge = (l, platformOnly) =>
  `<span class="badge l-${l}">${LABEL_VI[l]}</span>${platformOnly ? ' <span class="flag" data-tip="Platform-only · Adjust chưa có số liệu cấp creative">PLATFORM</span>' : ""}`;
const plat = (code) => `<span class="plat"><i style="background:${P.PLATFORMS[code].color}"></i>${P.PLATFORMS[code].name}</span>`;
const GATE_NAMES = ["Days", "Spend", "Installs", "Trust", "Stability"];
const gateChips = (g) =>
  `<span class="gates">${g
    .map(
      (s, i) =>
        `<span class="gate ${s}" data-tip="${GATE_NAMES[i]}: ${s === "pass" ? "đạt" : s === "fail" ? "chưa đạt" : "chưa tính"}">${icon(s === "pass" ? "check" : s === "fail" ? "x" : "minus", 11)}</span>`,
    )
    .join("")}</span>`;
const scoreCell = (s) =>
  s == null
    ? `<span class="pending" data-tip="Peer Group < 5 · chưa chấm" tabindex="0">—</span>`
    : `<span class="score"><span class="num">${s}</span><span class="bar"><span style="width:${s}%"></span></span></span>`;
const trustDot = (t) => {
  const c = t >= 82 ? "var(--success)" : t >= 70 ? "var(--warning)" : "var(--destructive)";
  return `<span class="trust"><i style="background:${c}"></i>${t}</span>`;
};

const state = { app: "all", os: "all", platform: "all", range: "30d", sort: { key: "spend", dir: -1 }, tab: "all", page: 1 };
const charts = [];

function shell(active, content) {
  const nav = [
    ["overview", "#/overview", "Tổng quan"],
    ["campaigns", "#/campaigns", "Campaigns"],
    ["creatives", "#/creatives", "Creatives"],
    ["insights", "#/insights", "Insights", 3],
    ["health", "#/health", "Sức khỏe dữ liệu", 6],
  ];
  const navHtml = nav
    .map(
      ([k, href, label, count]) =>
        `<a href="${href}" ${active === k ? 'aria-current="page"' : ""} data-tip-side="${label}" aria-label="${label}">${icon(k)}<span>${label}</span>${count ? `<span class="count">${count}</span>` : ""}</a>`,
    )
    .join("");
  const opt = (v, t, cur) => `<option value="${v}" ${cur === v ? "selected" : ""}>${t}</option>`;
  return `
  <div class="shell">
    <aside class="sidebar" aria-label="Điều hướng chính">
      <div class="brand">
        <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="9" y="1" width="8" height="8" fill="#77C3FC"/><rect x="0" y="10" width="8" height="8" fill="#2F5EC4"/><rect x="9" y="10" width="16" height="8" fill="#4D8BF3"/><rect x="9" y="19" width="16" height="7" fill="#2F5EC4"/></svg>
        <span>AdIntel</span>
      </div>
      <nav class="nav">${navHtml}</nav>
      <div class="nav-sep"></div>
      <nav class="nav"><a href="#/settings" ${active === "settings" ? 'aria-current="page"' : ""} aria-label="Cài đặt">${icon("settings")}<span>Cài đặt</span></a></nav>
      <div class="sidebar-foot">
        <span class="avatar">PT</span>
        <div class="who"><div>Phạm Tony</div><div class="role">operator</div></div>
      </div>
    </aside>
    <div class="main">
      <header class="header">
        <button class="btn btn-ghost icon-btn menu-btn" aria-label="Mở menu">${icon("menu")}</button>
        <select class="select" id="f-app" aria-label="App">
          ${opt("all", "Tất cả App", state.app)}${P.APPS.map((a) => opt(a.id, a.name, state.app)).join("")}
        </select>
        <select class="select" id="f-os" aria-label="OS">
          ${opt("all", "Android + iOS", state.os)}${opt("android", "Android", state.os)}${opt("ios", "iOS", state.os)}
        </select>
        <select class="select" id="f-platform" aria-label="Ad Platform">
          ${opt("all", "Mọi nền tảng", state.platform)}${Object.entries(P.PLATFORMS).map(([k, v]) => opt(k, v.name, state.platform)).join("")}
        </select>
        <select class="select" id="f-range" aria-label="Khoảng ngày">
          ${opt("7d", "7 ngày", state.range)}${opt("14d", "14 ngày", state.range)}${opt("30d", "30 ngày · 13/11–12/12", state.range)}${opt("90d", "90 ngày", state.range)}
        </select>
        <div class="spacer"></div>
        <span class="hide-sm muted" style="font-size:12px" data-tip="Cập nhật lần cuối · UTC+7">${icon("calendar", 14)} 09:15</span>
        <button class="btn btn-ghost icon-btn" aria-label="Thông báo" data-tip="6 cảnh báo dữ liệu">${icon("bell")}</button>
      </header>
      <main class="page" id="page">${content}</main>
    </div>
  </div>`;
}

function filteredCampaigns() {
  return P.CAMPAIGNS.filter(
    (c) =>
      (state.app === "all" || c.app.id === state.app) &&
      (state.os === "all" || c.os === state.os) &&
      (state.platform === "all" || c.platform === state.platform),
  );
}

function kpiStrip() {
  return `<section class="kpis" aria-label="Chỉ số chính">${P.KPIS.map((k) => {
    const cls = k.dir ? (k.good ? "up" : "down") : "";
    const arrow = k.dir === "up" ? "↑" : k.dir === "down" ? "↓" : "";
    return `<div class="kpi"><div class="k-label">${k.label}<span class="subtle" data-tip="${k.tip}" tabindex="0">${icon("info", 12)}</span></div>
      <div class="k-value">${k.value}</div>
      <div class="k-delta">${arrow ? `<span class="${cls}">${arrow} ${k.delta}</span> <span>vs 30 ngày trước</span>` : k.delta}</div></div>`;
  }).join("")}</section>`;
}

function overview() {
  const changes = P.LABEL_CHANGES.map(
    (c) => `<tr data-href="#/campaigns/${c.id}">
      <td class="name-cell"><div class="n" title="${esc(c.name)}">${esc(c.name)}</div><div class="s">${c.app.name} · ${c.os === "ios" ? "iOS" : "Android"}</div></td>
      <td>${plat(c.platform)}</td>
      <td><span class="badge l-${c.from}" style="opacity:.75">${c.from}</span> <span class="subtle">→</span> ${labelBadge(c.label)}</td>
      <td class="r">${money(c.spend)}</td><td class="r">${pct(c.roasD7)}</td>
      <td class="muted">${c.when}</td></tr>`,
  ).join("");
  const byPlat = [
    ["meta", 221430, 53.6],
    ["tiktok", 129880, 31.5],
    ["google", 61550, 14.9],
  ];
  return `
  <div class="page-head"><div><h1>Tổng quan</h1><div class="meta"><span>13/11 – 12/12/2026</span><span>·</span><span>UTC+7</span><span>·</span><span>USD</span></div></div></div>
  ${kpiStrip()}
  <div class="grid-2-1">
    <section class="panel"><div class="panel-head"><h2>Spend &amp; ROAS D7</h2>
      <div class="right"><span class="legend"><span><i style="background:var(--primary)"></i>Spend</span><span><i style="background:var(--accent)"></i>ROAS D7</span><span><i style="background:var(--surface-muted);border:1px dashed var(--foreground-subtle)"></i>Cohort chưa đủ D7</span></span></div></div>
      <div class="panel-body"><div class="chart" id="ch-main" style="height:340px"></div></div></section>
    <section class="panel"><div class="panel-head"><h2>Spend theo nền tảng</h2></div>
      <div class="panel-body"><div class="barlist">${byPlat
        .map(
          ([k, v, s]) =>
            `<div class="row"><span>${plat(k)}</span><span class="track"><span style="width:${s}%;background:${P.PLATFORMS[k].color}"></span></span><span class="v">${money(v)}<small>${s}%</small></span></div>`,
        )
        .join("")}</div>
      <div style="margin-top:24px;padding-top:16px;border-top:1px solid var(--border)">
        <div class="k-label muted" style="font-size:12px;font-weight:500;margin-bottom:10px">Label · Campaign</div>
        <div class="barlist">${[
          ["winner", 21],
          ["candidate", 34],
          ["learning", 88],
          ["fatigued", 9],
          ["underperform", 47],
        ]
          .map(
            ([l, n]) =>
              `<div class="row"><span>${labelBadge(l)}</span><span class="track"><span style="width:${(n / 88) * 100}%;background:var(--${{ winner: "success", candidate: "primary", learning: "foreground-subtle", fatigued: "warning", underperform: "destructive" }[l]})"></span></span><span class="v">${n}</span></div>`,
          )
          .join("")}</div></div></div></section>
  </div>
  <section class="panel"><div class="panel-head"><h2>Đổi Label gần đây</h2><div class="right"><a href="#/campaigns" class="btn btn-ghost">Tất cả</a></div></div>
    <div class="table-wrap"><table class="dt"><thead><tr><th>Campaign</th><th>Nền tảng</th><th>Label</th><th class="r">Spend</th><th class="r">ROAS D7</th><th>Khi nào</th></tr></thead>
    <tbody>${changes}</tbody></table></div></section>`;
}

function campaignsTable() {
  const all = filteredCampaigns();
  const counts = Object.fromEntries(P.LABELS.map((l) => [l, all.filter((c) => c.label === l).length]));
  let rows = state.tab === "all" ? all : all.filter((c) => c.label === state.tab);
  const { key, dir } = state.sort;
  rows = [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x == null) return 1;
    if (y == null) return -1;
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
  });
  const per = 15;
  const pages = Math.max(1, Math.ceil(rows.length / per));
  state.page = Math.min(state.page, pages);
  const slice = rows.slice((state.page - 1) * per, state.page * per);
  const th = (k, label, r = true, tip = "") =>
    `<th class="sortable ${r ? "r" : ""}" data-sort="${k}" ${key === k ? `aria-sort="${dir > 0 ? "ascending" : "descending"}"` : ""} ${tip ? `data-tip="${tip}"` : ""}>${label}<span class="arrow">${key === k ? (dir > 0 ? "↑" : "↓") : "↕"}</span></th>`;
  const tabs = [["all", "Tất cả", all.length], ...P.LABELS.map((l) => [l, l, counts[l]])]
    .map(
      ([k, t, n]) =>
        `<button class="tab" role="tab" data-tab="${k}" aria-selected="${state.tab === k}">${t}<span class="c">${n}</span></button>`,
    )
    .join("");
  const body = slice.length
    ? slice
        .map(
          (c) => `<tr data-href="#/campaigns/${c.id}">
      <td class="sticky-col"><input type="checkbox" aria-label="Chọn" onclick="event.stopPropagation()"></td>
      <td class="name-cell"><div class="n" title="${esc(c.name)}">${esc(c.name)}</div><div class="s">${c.app.name} · ${c.os === "ios" ? "iOS" : "Android"} · ${c.days} ngày</div></td>
      <td>${labelBadge(c.label)}</td><td>${plat(c.platform)}</td>
      <td class="r">${money(c.spend)}</td><td class="r">${int(c.installs)}</td><td class="r">${c.cpi == null ? pending() : money(c.cpi, 2)}</td>
      <td class="r">${pct(c.roasD7)}</td><td class="r">${c.ctr.toFixed(2)}%</td>
      <td>${scoreCell(c.score)}</td><td>${gateChips(c.gates)}</td><td class="r">${trustDot(c.trust)}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="12"><div class="empty"><b>Không có campaign</b><span>Đổi bộ lọc App / OS / nền tảng</span></div></td></tr>`;
  return `
  <div class="toolbar"><div class="tabs" role="tablist">${tabs}</div>
    <div class="right"><input class="input" type="search" placeholder="Tìm campaign…" aria-label="Tìm campaign">
    <button class="btn">${icon("filter")} Lọc</button><button class="btn btn-ghost icon-btn" aria-label="Cột" data-tip="Chọn cột">${icon("columns")}</button>
    <button class="btn btn-ghost icon-btn" aria-label="Export" data-tip="Export CSV">${icon("download")}</button></div></div>
  <div class="table-wrap"><table class="dt"><thead><tr>
    <th class="sticky-col" style="width:36px"><input type="checkbox" aria-label="Chọn tất cả"></th>
    <th>Campaign</th><th>Label</th><th>Nền tảng</th>
    ${th("spend", "Spend")}${th("installs", "Installs", true, "Attributed Installs · Adjust")}${th("cpi", "CPI")}${th("roasD7", "ROAS D7")}${th("ctr", "Link CTR")}
    ${th("score", "Score", false)}<th data-tip="Days · Spend · Installs · Trust · Stability">Gates</th>${th("trust", "Trust", true, "Data Trust")}
  </tr></thead><tbody>${body}</tbody></table></div>
  <div class="pager"><span class="num">${rows.length ? (state.page - 1) * per + 1 : 0}–${Math.min(state.page * per, rows.length)} / ${rows.length}</span>
    <div class="right"><button class="btn btn-ghost" data-page="-1" ${state.page <= 1 ? "disabled" : ""}>Trước</button><button class="btn btn-ghost" data-page="1" ${state.page >= pages ? "disabled" : ""}>Sau</button></div></div>`;
}

function campaigns() {
  return `
  <div class="page-head"><div><h1>Campaigns</h1><div class="meta"><span>Cohort D7</span><span>·</span><span>Formula v3</span></div></div></div>
  <section class="panel" id="camp-panel">${campaignsTable()}</section>`;
}

function campaignDetail(id) {
  const c = P.CAMPAIGNS.find((x) => x.id === id) || P.CAMPAIGNS[0];
  const gateDefs = [
    ["Days", `${c.days} / ${c.os === "ios" ? 10 : 7} ngày`],
    ["Spend", `${money(c.spend)} / $2,500`],
    ["Installs", `${c.installs == null ? "Pending" : int(c.installs)} / 400`],
    ["Trust", `Coverage 96 · Trust ${c.trust} / 90 · 82`],
    ["Stability", `Good Time Ratio ${c.label === "winner" ? 74 : 52}% / 68%`],
  ];
  const gates = gateDefs
    .map(
      ([n, d], i) =>
        `<div class="gate-row"><span class="gate ${c.gates[i]}">${icon(c.gates[i] === "pass" ? "check" : c.gates[i] === "fail" ? "x" : "minus", 11)}</span><span class="t">G${i + 1} ${n}</span><span class="d">${d}</span></div>`,
    )
    .join("");
  const comps = [
    ["Revenue", "ROAS D7", 0.35, 84],
    ["Acquisition", "CPI", 0.2, 71],
    ["Conversion", "IPM", 0.15, 77],
    ["Retention", "Ret D7", 0.1, 62],
    ["Stability", "CV ROAS", 0.1, 80],
    ["Trust", "Data Trust", 0.1, c.trust],
  ]
    .map(
      ([n, m, w, v]) =>
        `<div class="comp"><span data-tip="${m} · percentile trong Peer Group">${n}</span><span class="score"><span class="bar" style="width:100%"><span style="width:${v}%"></span></span></span><span class="w">×${w}</span><span class="v">${v}</span></div>`,
    )
    .join("");
  const verdict = { winner: "Scale", candidate: "Hold", fatigued: "Refresh creative", underperform: "Cut" }[c.label];
  const reco =
    c.label === "learning" || c.roasD7 == null
      ? `<div class="empty" style="padding:24px 0"><b>Chưa đủ dữ liệu</b><span>Đạt G1–G3 để yêu cầu gợi ý</span></div>`
      : `<div class="reco">
      <div class="reco-verdict"><span class="verdict v-${c.label}">${verdict}</span><span class="muted" style="font-size:12px">Gemini · prompt v4 · đã kiểm chứng</span></div>
      <div><h3>Căn cứ</h3><ul class="claims">
        <li>ROAS D7 ${pct(c.roasD7)}, percentile 84 trong Peer Group 23 <span class="chip chip-ev" data-tip="E2 · ROAS D7 = ${pct(c.roasD7)} · P84">E2</span></li>
        <li>CPI ${money(c.cpi, 2)}, percentile 71 <span class="chip chip-ev" data-tip="E4 · CPI = ${money(c.cpi, 2)} · P71">E4</span></li>
        <li>Good Time Ratio 74% ≥ 68% <span class="chip chip-ev" data-tip="E9 · GTR = 74%">E9</span></li></ul></div>
      <div><h3>Ngược chiều</h3><ul class="counter">
        <li>Acceleration IPM âm 2 ngày gần nhất <span class="chip chip-ev" data-tip="E11 · Accel IPM = −0.4, −0.2">E11</span></li></ul></div>
      <div class="reco-foot"><span>1,840 token · $0.002</span><div class="right"><button class="btn btn-ghost btn-danger" data-act="reject">Bỏ qua</button><button class="btn btn-primary" data-act="accept">Chấp nhận</button></div></div></div>`;
  const creatives = P.CREATIVES.slice(0, 5)
    .map(
      (cr) =>
        `<tr data-href="#/creatives"><td class="name-cell"><div class="n">${esc(cr.name)}</div><div class="s">${cr.format} · ${cr.duration}${cr.platformOnly ? " · platform-only" : ""}</div></td><td class="r">${money(cr.spend)}</td><td class="r">${cr.ctr.toFixed(2)}%</td><td class="r">${cr.hookRate.toFixed(1)}%</td><td>${labelBadge(cr.label)}</td></tr>`,
    )
    .join("");
  return `
  <div class="page-head"><div><div class="crumb"><a href="#/campaigns">Campaigns</a> /</div>
    <h1 style="max-width:760px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.name)}">${esc(c.name)}</h1>
    <div class="meta">${labelBadge(c.label)}${plat(c.platform)}<span>${c.app.name}</span><span>·</span><span>${c.os === "ios" ? "iOS" : "Android"}</span><span>·</span><span class="num">ID 120211458830017</span></div></div>
    <div class="actions"><button class="btn">${icon("download")} Export</button><button class="btn btn-primary" id="btn-reco">${icon("sparkle")} Gợi ý AI</button></div></div>
  <section class="kpis">${[
    ["Spend", money(c.spend)],
    ["Installs", int(c.installs)],
    ["CPI", c.cpi == null ? pending() : money(c.cpi, 2)],
    ["ROAS D7", pct(c.roasD7)],
    ["Link CTR", c.ctr.toFixed(2) + "%"],
    ["Score", c.score == null ? pending() : c.score],
  ]
    .map(([l, v]) => `<div class="kpi"><div class="k-label">${l}</div><div class="k-value">${v}</div></div>`)
    .join("")}</section>
  <div class="grid-1-1">
    <section class="panel"><div class="panel-head"><h2>Gates</h2><div class="right muted" style="font-size:12px">Formula v3</div></div><div class="panel-body" style="padding-top:4px;padding-bottom:4px"><div class="gate-list">${gates}</div></div></section>
    <section class="panel"><div class="panel-head"><h2>Score</h2><div class="right muted" style="font-size:12px">Peer Group 23</div></div><div class="panel-body">
      <div class="score-big"><b>${c.score ?? "—"}</b><span class="muted">/ 100</span></div>${comps}</div></section>
  </div>
  <div class="grid-2-1">
    <section class="panel"><div class="panel-head"><h2>Cohort ROAS</h2><div class="right"><div class="seg" role="group" aria-label="Doanh thu"><button aria-pressed="true">All</button><button aria-pressed="false">Ad</button><button aria-pressed="false">IAP</button><button aria-pressed="false">Sub</button></div></div></div>
      <div class="panel-body"><div class="chart" id="ch-cohort"></div></div></section>
    <section class="panel" id="reco-panel"><div class="panel-head"><h2>Gợi ý AI</h2></div><div class="panel-body">${reco}</div></section>
  </div>
  <div class="grid-1-1">
    <section class="panel"><div class="panel-head"><h2>Velocity · ROAS D7</h2></div><div class="panel-body"><div class="chart" id="ch-vel" style="height:200px"></div></div></section>
    <section class="panel"><div class="panel-head"><h2>Creatives</h2><div class="right"><a class="btn btn-ghost" href="#/creatives">Tất cả</a></div></div>
      <div class="table-wrap"><table class="dt"><thead><tr><th>Creative</th><th class="r">Spend</th><th class="r">Link CTR</th><th class="r">Hook Rate</th><th>Label</th></tr></thead><tbody>${creatives}</tbody></table></div></section>
  </div>`;
}

function creatives() {
  const cards = P.CREATIVES.map(
    (c) => `<article class="ccard" tabindex="0">
    <div class="thumb">${icon("play", 28)}<span class="tl">${labelBadge(c.label, c.platformOnly)}</span><span class="tr num">${c.duration}</span></div>
    <div class="cb"><div class="cn" title="${esc(c.name)}">${esc(c.name)}</div>
      <div class="s muted" style="font-size:11px;margin-top:2px;display:flex;gap:8px">${c.platforms.map(plat).join("")}</div>
      <div class="cm"><div>Spend<b>${money(c.spend)}</b></div><div>CTR<b>${c.ctr.toFixed(2)}%</b></div><div>IPM<b>${c.ipm == null ? "—" : c.ipm.toFixed(1)}</b></div></div>
      <div class="attrs">${c.attrs.map((a) => `<span class="chip">${a}</span>`).join("")}</div></div></article>`,
  ).join("");
  return `
  <div class="page-head"><div><h1>Creatives</h1><div class="meta"><span>Gộp theo Creative Identity</span></div></div>
    <div class="actions"><div class="seg" role="group" aria-label="Kiểu xem"><button aria-pressed="true">Lưới</button><button aria-pressed="false">Bảng</button></div></div></div>
  <section class="panel">
    <div class="toolbar"><div class="tabs" role="tablist"><button class="tab" aria-selected="true">Tất cả<span class="c">28</span></button>${P.LABELS.map((l) => `<button class="tab" aria-selected="false">${l}</button>`).join("")}<button class="tab" aria-selected="false">Chưa có Attribute<span class="c">142</span></button></div>
      <div class="right"><input class="input" type="search" placeholder="Tìm creative…" aria-label="Tìm creative"><button class="btn">${icon("filter")} Attribute</button></div></div>
    <div class="cgrid">${cards}</div></section>`;
}

function insights() {
  const lift = P.LIFT.map((r) => {
    const scale = (v) => Math.min(100, (v / 4) * 100);
    return `<tr><td class="name-cell"><div class="n">${r.value}</div><div class="s">${r.attr}</div></td>
      <td class="r">${r.withN}</td><td class="r">${pct(r.wrWith, 0)}</td><td class="r">${pct(r.wrWithout, 0)}</td>
      <td class="r" style="color:${r.lo > 1 ? "var(--success)" : r.hi < 1 ? "var(--destructive)" : "inherit"}">${r.lift.toFixed(2)}×</td>
      <td><div class="ci" data-tip="95% CI ${r.lo}–${r.hi}"><div class="axis"></div><div class="one" style="left:${scale(1)}%"></div><div class="range" style="left:${scale(r.lo)}%;width:${scale(r.hi) - scale(r.lo)}%"></div><div class="pt" style="left:${scale(r.lift)}%"></div></div></td></tr>`;
  }).join("");
  const row = (i) => `<div class="insight" data-id="${i.id}">
    <div class="stmt">${i.text}</div>
    <div class="acts">${
      i.status === "proposed"
        ? `<button class="btn btn-ghost btn-danger" data-act="retire">Bỏ</button><button class="btn btn-primary" data-act="confirm">${icon("check")} Confirm</button>`
        : `<span class="badge ${i.status === "confirmed" ? "l-winner" : "l-learning"}">${i.status}</span>`
    }</div>
    <div class="ev">${i.ev.map((e) => `<span class="chip chip-ev">${e}</span>`).join("")}<span>${i.n}</span><span>·</span><span>${i.when}</span></div></div>`;
  return `
  <div class="page-head"><div><h1>Insights</h1><div class="meta"><span>Lift · Win rate theo Creative Attribute</span></div></div>
    <div class="actions"><div class="seg" role="group" aria-label="Nguồn"><button aria-pressed="true" data-tip="Dựa trên Adjust">MMP</button><button aria-pressed="false" data-tip="Chỉ số nền tảng · tách riêng">Platform-only</button></div></div></div>
  <div class="grid-1-1">
    <section class="panel"><div class="panel-head"><h2>Chờ duyệt</h2><span class="badge l-candidate">${P.INSIGHTS.filter((x) => x.status === "proposed").length}</span></div>
      <div id="ins-proposed">${P.INSIGHTS.filter((x) => x.status === "proposed").map(row).join("")}</div>
      <div class="panel-head" style="border-top:1px solid var(--border)"><h2>Đã xử lý</h2></div>
      <div id="ins-done">${P.INSIGHTS.filter((x) => x.status !== "proposed").map(row).join("")}</div></section>
    <section class="panel"><div class="panel-head"><h2>Lift</h2><div class="right muted" style="font-size:12px">Android · Meta · D7</div></div>
      <div class="table-wrap"><table class="dt"><thead><tr><th>Attribute</th><th class="r">n</th><th class="r" data-tip="Win rate có X">WR có</th><th class="r" data-tip="Win rate không có X">WR không</th><th class="r">Lift</th><th>95% CI</th></tr></thead><tbody>${lift}</tbody></table></div>
      <div class="pager"><span>n ≥ 20 mỗi phía · Attribute confidence ≥ 0.9</span></div></section>
  </div>`;
}

function health() {
  const stat = [
    ["Coverage", "97.4%", ""],
    ["Freshness", "88", ""],
    ["Gaps", "3", "warn"],
    ["Anomaly Hold", "1", "bad"],
    ["Unmapped / Orphan", "2", "warn"],
    ["FX", "Provisional", "warn"],
  ]
    .map(([l, v, c]) => `<div class="hcell ${c}"><div class="k-label">${l}</div><div class="k-value" style="${v.length > 6 ? "font-size:18px" : ""}">${v}</div></div>`)
    .join("");
  const kindName = { anomaly: "Anomaly Hold", gap: "Gap", unmapped: "Unmapped Campaign", orphan: "Orphan Campaign", untracked: "Untracked Ad Account", fx: "Provisional FX" };
  const alerts = P.ALERTS.map(
    (a) => `<tr><td><span class="badge ${a.sev === "bad" ? "l-underperform" : "l-fatigued"}">${kindName[a.kind]}</span></td>
    <td class="name-cell"><div class="n">${esc(a.ref)}</div></td><td class="muted">${esc(a.detail)}</td>
    <td class="r"><button class="btn ${a.kind === "anomaly" ? "btn-primary" : ""}" data-alert="${a.kind}">${a.action}</button></td></tr>`,
  ).join("");
  const heat = P.HEAT.map(
    (row, i) =>
      `<div class="hr"><span class="hl" title="${P.ACCOUNTS[i]}">${P.ACCOUNTS[i]}</span>${row
        .map((s, h) => `<span class="c c-${s}" title="${h < 24 ? "11/12" : "12/12"} ${String(h % 24).padStart(2, "0")}:00 · ${s}"></span>`)
        .join("")}</div>`,
  ).join("");
  return `
  <div class="page-head"><div><h1>Sức khỏe dữ liệu</h1><div class="meta"><span>48 giờ gần nhất · UTC+7</span></div></div></div>
  <section class="hstrip">${stat}</section>
  <section class="panel"><div class="panel-head"><h2>Cảnh báo</h2><span class="badge l-fatigued">${P.ALERTS.length}</span></div>
    <div class="table-wrap"><table class="dt"><thead><tr><th>Loại</th><th>Đối tượng</th><th>Chi tiết</th><th class="r"></th></tr></thead><tbody>${alerts}</tbody></table></div></section>
  <section class="panel"><div class="panel-head"><h2>Watermark theo giờ</h2>
    <div class="right legend"><span><i class="c-ok"></i>ok</span><span><i class="c-gap"></i>gap</span><span><i class="c-hold"></i>anomaly hold</span><span><i class="c-pend"></i>pending</span></div></div>
    <div class="panel-body" style="overflow-x:auto"><div class="heat" style="min-width:760px">${heat}
      <div class="hr"><span></span>${Array.from({ length: 48 }, (_, h) => `<span class="subtle" style="text-align:center">${h % 6 === 0 ? String(h % 24).padStart(2, "0") : ""}</span>`).join("")}</div></div></div></section>`;
}

const permState = { role: "operator", overrides: {} };
function permMatrix() {
  const def = P.ROLE_DEFAULTS[permState.role];
  const head = P.PERM_ACTIONS.map((a) => `<th class="c">${a.replace(/_/g, " ")}</th>`).join("");
  const body = P.PERM_FEATURES.map(([f, acts]) => {
    const cells = P.PERM_ACTIONS.map((a) => {
      if (!acts.includes(a)) return `<td class="c"><span class="perm na"></span></td>`;
      const k = `${f}.${a}`;
      const base = def(f, a);
      const ov = permState.overrides[k];
      const cls = ov === "grant" ? "grant" : ov === "revoke" ? "revoke" : base ? "on" : "";
      const sym = cls === "revoke" ? icon("x", 12) : cls ? icon("check", 12) : "";
      const tip = ov ? `${k} · ${ov} so với role` : `${k} · ${base ? "theo role" : "không có"}`;
      return `<td class="c"><button class="perm ${cls}" data-perm="${k}" data-base="${base}" aria-pressed="${!!cls && cls !== "revoke"}" aria-label="${k}" data-tip="${tip}">${sym}</button></td>`;
    }).join("");
    return `<tr><td class="feat">${f}</td>${cells}</tr>`;
  }).join("");
  const n = Object.keys(permState.overrides).length;
  return `<table class="dt matrix"><thead><tr><th>Feature</th>${head}</tr></thead><tbody>${body}</tbody></table>
    <div class="pager"><span class="legend"><span><i style="background:var(--primary)"></i>theo role</span><span><i style="background:var(--success-soft);border:1px solid var(--success)"></i>grant</span><span><i style="background:var(--destructive-soft);border:1px solid var(--destructive)"></i>revoke</span></span>
    <div class="right"><span class="muted" style="align-self:center;margin-right:8px">${n} thay đổi</span><button class="btn btn-ghost" id="perm-reset" ${n ? "" : "disabled"}>Hoàn tác</button><button class="btn btn-primary" id="perm-save" ${n ? "" : "disabled"}>Lưu</button></div></div>`;
}

function settings() {
  const sub = [
    ["Kết nối", false],
    ["Apps", false],
    ["Naming Convention", false],
    ["Formula", false],
    ["FX", false],
    ["Users & quyền", true],
    ["Bảo mật", false],
    ["Audit", false],
    ["API keys", false],
  ]
    .map(([t, on]) => (on ? `<a href="#/settings" aria-current="page">${t}</a>` : `<span data-tip="Ngoài phạm vi prototype">${t}</span>`))
    .join("");
  return `
  <div class="page-head"><div><h1>Cài đặt</h1></div></div>
  <div class="settings"><nav class="subnav" aria-label="Cài đặt">${sub}</nav>
    <section class="panel"><div class="panel-head"><span class="avatar">NL</span><div><h2>Nguyễn Linh</h2><div class="muted" style="font-size:12px">linh.nguyen@lutech.vn · 2FA bật</div></div>
      <div class="right"><label class="field-label" for="role-sel">Role</label><select class="select" id="role-sel">${["viewer", "operator", "admin"].map((r) => `<option ${permState.role === r ? "selected" : ""}>${r}</option>`).join("")}</select>
      <label class="field-label" for="scope-sel">App Scope</label><select class="select" id="scope-sel"><option>Tất cả App</option><option selected>Block Jewel, Sort Master</option></select></div></div>
      <div class="table-wrap" id="perm-wrap">${permMatrix()}</div></section></div>`;
}

function toast(msg) {
  $(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast";
  t.innerHTML = `${icon("check")} ${msg}`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}

function stepUp(onOk) {
  const o = document.createElement("div");
  o.className = "overlay";
  o.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="su-t"><h2 id="su-t">Xác thực lại</h2>
    <label>Mã 2FA<input class="input num" inputmode="numeric" maxlength="6" placeholder="000000" id="su-code"></label>
    <div class="row"><button class="btn btn-ghost" data-x>Hủy</button><button class="btn btn-primary" data-ok disabled>Xác nhận</button></div></div>`;
  document.body.appendChild(o);
  const code = $("#su-code", o);
  const ok = $("[data-ok]", o);
  code.focus();
  code.addEventListener("input", () => (ok.disabled = code.value.replace(/\D/g, "").length !== 6));
  const close = () => o.remove();
  $("[data-x]", o).onclick = close;
  o.addEventListener("keydown", (e) => e.key === "Escape" && close());
  ok.onclick = () => {
    close();
    onOk();
  };
}

function lineChart(el, opts) {
  if (!window.echarts || !el) return;
  const ch = window.echarts.init(el, null, { renderer: "svg" });
  ch.setOption({
    textStyle: { fontFamily: "Be Vietnam Pro, system-ui, sans-serif", color: "#5B6678" },
    grid: { left: 8, right: 8, top: 16, bottom: 4, containLabel: true },
    tooltip: { trigger: "axis", borderColor: "#E4E7EC", textStyle: { fontSize: 12, color: "#111A2E" } },
    ...opts,
  });
  charts.push(ch);
}
const axisStyle = {
  axisLine: { lineStyle: { color: "#E4E7EC" } },
  axisTick: { show: false },
  axisLabel: { fontSize: 11, color: "#5B6678" },
  splitLine: { lineStyle: { color: "#EEF1F5" } },
};

function currentCampaign() {
  const id = location.hash.split("/")[2];
  return P.CAMPAIGNS.find((x) => x.id === id) || P.CAMPAIGNS[0];
}

function renderCharts(route) {
  charts.splice(0).forEach((c) => c.dispose());
  if (route === "overview") {
    lineChart($("#ch-main"), {
      xAxis: { type: "category", data: P.DAYS, ...axisStyle, splitLine: { show: false } },
      yAxis: [
        { type: "value", ...axisStyle, axisLabel: { ...axisStyle.axisLabel, formatter: (v) => `$${v / 1000}k` } },
        { type: "value", ...axisStyle, splitLine: { show: false }, axisLabel: { ...axisStyle.axisLabel, formatter: "{value}%" } },
      ],
      series: [
        { name: "Spend", type: "bar", data: P.SERIES.spend, itemStyle: { color: "#2F5EC4", borderRadius: [2, 2, 0, 0] }, barMaxWidth: 14 },
        {
          name: "ROAS D7",
          type: "line",
          yAxisIndex: 1,
          data: P.SERIES.roas,
          smooth: 0.3,
          symbol: "none",
          lineStyle: { color: "#4D8BF3", width: 2 },
          markArea: { itemStyle: { color: "rgba(138,148,166,0.08)" }, data: [[{ xAxis: P.DAYS[25] }, { xAxis: P.DAYS[29] }]] },
        },
      ],
    });
  }
  if (route === "campaign") {
    const ages = ["D0", "D1", "D3", "D7", "D14", "D30"];
    const d7 = (currentCampaign().roasD7 ?? 0.3) * 100;
    const curve = [0.19, 0.36, 0.61, 1, 1.35].map((k) => +(d7 * k).toFixed(1)).concat([null]);
    const peer = [0.19, 0.36, 0.61, 1, 1.36, 1.95].map((k) => +(36.5 * k).toFixed(1));
    lineChart($("#ch-cohort"), {
      xAxis: { type: "category", data: ages, ...axisStyle, splitLine: { show: false } },
      yAxis: { type: "value", ...axisStyle, axisLabel: { ...axisStyle.axisLabel, formatter: "{value}%" } },
      legend: { bottom: 0, itemWidth: 12, itemHeight: 3, textStyle: { fontSize: 11 } },
      grid: { left: 8, right: 8, top: 16, bottom: 28, containLabel: true },
      series: [
        { name: "Campaign", type: "line", data: curve, symbolSize: 6, lineStyle: { color: "#2F5EC4", width: 2 }, itemStyle: { color: "#2F5EC4" } },
        { name: "Median Peer Group", type: "line", data: peer, symbol: "none", lineStyle: { color: "#8A94A6", type: "dashed", width: 1.5 } },
        { name: "Break-even", type: "line", data: [100, 100, 100, 100, 100, 100], symbol: "none", lineStyle: { color: "#11743A", width: 1, type: "dotted" } },
      ],
    });
    const v = [1.2, 0.8, 1.6, -0.4, 0.9, 1.1, 0.3, -0.2, 0.6, 0.4, -0.6, -0.3, 0.2, -0.4];
    lineChart($("#ch-vel"), {
      xAxis: { type: "category", data: P.DAYS.slice(-14), ...axisStyle, splitLine: { show: false } },
      yAxis: { type: "value", ...axisStyle, axisLabel: { ...axisStyle.axisLabel, formatter: "{value} pt" } },
      series: [{ name: "Velocity", type: "bar", data: v.map((x) => ({ value: x, itemStyle: { color: x >= 0 ? "#4D8BF3" : "#B42318" } })), barMaxWidth: 12 }],
    });
  }
}

function bindCommon() {
  $$("tr[data-href]").forEach((tr) => tr.addEventListener("click", () => (location.hash = tr.dataset.href)));
  const sync = (id, key) => {
    const el = $(id);
    if (el) el.addEventListener("change", () => {
      state[key] = el.value;
      state.page = 1;
      route();
    });
  };
  sync("#f-app", "app");
  sync("#f-os", "os");
  sync("#f-platform", "platform");
  sync("#f-range", "range");
  $$(".seg").forEach((g) =>
    $$("button", g).forEach((b) =>
      b.addEventListener("click", () => {
        $$("button", g).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      }),
    ),
  );
}

function bindCampaigns() {
  const panel = $("#camp-panel");
  if (!panel) return;
  panel.addEventListener("click", (e) => {
    const s = e.target.closest("[data-sort]");
    const t = e.target.closest("[data-tab]");
    const p = e.target.closest("[data-page]");
    if (s) {
      const k = s.dataset.sort;
      state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : -1 };
    } else if (t) {
      state.tab = t.dataset.tab;
      state.page = 1;
    } else if (p) {
      state.page += Number(p.dataset.page);
    } else return;
    panel.innerHTML = campaignsTable();
    $$("tr[data-href]", panel).forEach((tr) => tr.addEventListener("click", () => (location.hash = tr.dataset.href)));
  });
}

function bindDetail() {
  const panel = $("#reco-panel");
  if (!panel) return;
  $("#btn-reco")?.addEventListener("click", () => {
    const body = $(".panel-body", panel);
    const keep = body.innerHTML;
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px"><div class="skel" style="height:24px;width:40%"></div><div class="skel" style="height:14px"></div><div class="skel" style="height:14px;width:85%"></div><div class="skel" style="height:14px;width:70%"></div></div>`;
    setTimeout(() => {
      body.innerHTML = keep;
      toast("Đã tạo gợi ý mới · verifier: pass");
    }, 900);
  });
  panel.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    $(".reco-foot .right", panel).innerHTML = `<span class="badge ${b.dataset.act === "accept" ? "l-winner" : "l-learning"}">${b.dataset.act === "accept" ? "Đã chấp nhận" : "Đã bỏ qua"}</span>`;
  });
}

function bindInsights() {
  $$(".insight [data-act]").forEach((b) =>
    b.addEventListener("click", () => {
      const card = b.closest(".insight");
      const ok = b.dataset.act === "confirm";
      $(".acts", card).innerHTML = `<span class="badge ${ok ? "l-winner" : "l-learning"}">${ok ? "confirmed" : "retired"}</span>`;
      $("#ins-done").prepend(card);
      toast(ok ? "Insight đã confirm" : "Insight đã bỏ");
    }),
  );
}

function bindHealth() {
  $$("[data-alert]").forEach((b) =>
    b.addEventListener("click", () => {
      b.closest("tr").style.opacity = 0.45;
      b.disabled = true;
      toast(`${b.textContent} · đã ghi audit`);
    }),
  );
}

function bindSettings() {
  const wrap = $("#perm-wrap");
  if (!wrap) return;
  const redraw = () => (wrap.innerHTML = permMatrix());
  wrap.addEventListener("click", (e) => {
    const b = e.target.closest("[data-perm]");
    if (b) {
      const k = b.dataset.perm;
      const base = b.dataset.base === "true";
      if (permState.overrides[k]) delete permState.overrides[k];
      else permState.overrides[k] = base ? "revoke" : "grant";
      redraw();
    }
    if (e.target.closest("#perm-reset")) {
      permState.overrides = {};
      redraw();
    }
    if (e.target.closest("#perm-save")) {
      stepUp(() => {
        permState.overrides = {};
        redraw();
        toast("Đã lưu quyền · đã ghi audit");
      });
    }
  });
  $("#role-sel").addEventListener("change", (e) => {
    permState.role = e.target.value;
    permState.overrides = {};
    redraw();
  });
}

function route() {
  const h = location.hash.replace(/^#\/?/, "") || "overview";
  const [name, id] = h.split("/");
  let html;
  let active = name;
  let chartKey = name;
  if (name === "campaigns" && id) {
    html = campaignDetail(id);
    active = "campaigns";
    chartKey = "campaign";
  } else {
    const views = { overview, campaigns, creatives, insights, health, settings };
    html = (views[name] || overview)();
    if (!views[name]) active = "overview";
  }
  $$(".overlay, .toast").forEach((n) => n.remove());
  $("#app").innerHTML = shell(active, html);
  window.scrollTo(0, 0);
  bindCommon();
  bindCampaigns();
  bindDetail();
  bindInsights();
  bindHealth();
  bindSettings();
  renderCharts(chartKey);
}

window.addEventListener("hashchange", route);
window.addEventListener("resize", () => charts.forEach((c) => c.resize()));
document.fonts?.ready.then(() => charts.forEach((c) => c.resize()));
route();
