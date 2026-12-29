"use strict";

const params = new URLSearchParams(location.search);
const state = {
  role: ROLES[params.get("role")] ? params.get("role") : "system",
  app: "",
  os: "",
  range: "14",
  label: "",
  q: "",
  view: "grid",
};

const PAGES = {
  overview: ["Tổng quan", "layout-dashboard", overviewPage],
  campaigns: ["Chiến dịch", "chart-line", campaignsPage],
  creatives: ["Creative", "image", creativesPage],
  insights: ["Insight", "lightbulb", insightsPage],
  "data-health": ["Sức khỏe dữ liệu", "activity", healthPage],
  settings: ["Cài đặt", "settings", settingsPage],
};
const ME = { system: 0, branch: 2, leader: 3, operator: 6 };
const allowed = (page) =>
  page === "data-health" ? state.role === "system" : page === "settings" ? RANK[state.role] >= 1 : true;
const usesFilters = (page) => ["overview", "campaigns", "creatives", "insights"].includes(page);

const appOptions = [["", "Tất cả App"], ...Object.entries(APPS).map(([key, app]) => [key, app.name])];
const osOptions = [
  ["", "Tất cả OS"],
  ["Android", "Android"],
  ["iOS", "iOS"],
];
const rangeOptions = [
  ["7", "7 ngày qua"],
  ["14", "14 ngày qua"],
  ["30", "30 ngày qua"],
];
const filterControls = (suffix = "") =>
  select(`app${suffix}`, "App", appOptions, state.app) +
  select(`os${suffix}`, "Hệ điều hành", osOptions, state.os) +
  select(`range${suffix}`, "Khoảng ngày", rangeOptions, state.range);

function sidebar(page) {
  const me = USERS[ME[state.role]];
  const links = Object.entries(PAGES)
    .filter(([key]) => allowed(key))
    .map(
      ([key, [name, glyph]]) => `<a href="#/${key}" title="${name}"${key === page ? ` aria-current="page"` : ""}>
    ${icon(glyph)}<span>${name}</span>${key === "data-health" ? `<span class="count" title="8 mục cần xử lý">8</span>` : ""}</a>`,
    )
    .join("");
  return `<aside class="side"><a class="brand" href="#/overview">${LOGO}<span><b>LUTECH</b>Ads Analytics</span></a><nav class="nav" aria-label="Chính">${links}</nav>
    <div class="side-end"><div class="tryrole"><label for="role">Prototype: xem với role</label>${select(
      "role",
      "Xem với role",
      Object.entries(ROLES).map(([k, r]) => [k, r.name]),
      state.role,
    )}</div>
    <p class="fresh">Cập nhật 12:06 hôm nay</p><a class="me" href="#/login" title="Đăng xuất">${avatar(me)}<span><b>${me.name}</b><small>${ROLES[state.role].name}</small></span>${icon("log-out")}</a></div></aside>`;
}

function render() {
  const [page = "overview", section] = location.hash.replace(/^#\/?/, "").split("/");
  if (page === "login") {
    $("#root").innerHTML = loginPage();
    return;
  }
  const key = PAGES[page] && allowed(page) ? page : "overview";
  const [name, , view] = PAGES[key];
  const active = [state.app, state.os].filter(Boolean).length;
  const filters = usesFilters(key)
    ? `<span class="filters">${filterControls()}</span><button class="btn only-small" type="button" id="more">${icon("sliders-horizontal", true)}Bộ lọc${active ? ` (${active})` : ""}</button>`
    : "";
  $("#root").innerHTML =
    `<div class="app">${sidebar(key)}<main class="sheet"><header class="top"><button class="icon-btn only-small" type="button" id="menu" aria-label="Mở menu">${icon("menu")}</button>
    <h1>${name}</h1><span class="grow"></span>${filters}</header>${view(section)}</main></div>`;
  bindTrend();
}

function filterDrawer() {
  openDrawer({
    title: "Bộ lọc",
    content: `<div class="stack">${filterControls("-m")}</div>`,
    footer: `<button class="btn primary" type="button" data-close style="flex:1">Xem kết quả</button>`,
  });
}

function markDirty() {
  const boxes = $$(".drawer .box:not(:disabled)");
  const changed =
    boxes.filter((b) => b.getAttribute("aria-checked") !== b.dataset.base).length + $$(".drawer [data-touched]").length;
  const save = $("#save");
  if (!save) return;
  save.disabled = changed === 0;
  $("#dirty").textContent = changed ? `${changed} thay đổi chưa lưu` : "Chưa có thay đổi";
}

document.addEventListener("click", (event) => {
  const at = (selector) => event.target.closest(selector);
  let hit;
  if (at("[data-close]")) closeOverlay();
  else if ((hit = at(".box"))) {
    const on = hit.getAttribute("aria-checked") !== "true";
    const base = hit.dataset.base === "true";
    hit.setAttribute("aria-checked", on);
    hit.classList.toggle("added", on && !base);
    hit.classList.toggle("removed", !on && base);
    $("svg", hit).innerHTML = !on && base ? ICONS.x : ICONS.check;
    markDirty();
  } else if ((hit = at("[data-app-pick]"))) {
    hit.setAttribute("aria-pressed", hit.getAttribute("aria-pressed") !== "true");
    hit.toggleAttribute("data-touched");
    markDirty();
  } else if ((hit = at(".switch"))) {
    hit.setAttribute("aria-checked", hit.getAttribute("aria-checked") !== "true");
    hit.toggleAttribute("data-touched");
    markDirty();
  } else if (at("#save")) {
    closeOverlay();
    toast("Đã lưu thay đổi");
  } else if ((hit = at("[data-toast]"))) toast(hit.dataset.toast);
  else if ((hit = at("[data-seg]"))) {
    const value = hit.dataset.seg;
    if (value === "grid" || value === "list") state.view = value;
    else state.label = value;
    render();
    $(`[data-seg="${value}"]`)?.focus();
  } else if (at("[data-clear]")) {
    Object.assign(state, { label: "", q: "", app: "", os: "" });
    render();
  } else if ((hit = at("[data-insight]"))) {
    INSIGHTS[hit.dataset.insight].status = hit.dataset.to;
    toast(hit.dataset.to === "confirmed" ? "Đã duyệt Insight" : "Đã bỏ Insight");
    render();
  } else if ((hit = at("[data-campaign]"))) campaignDrawer(CAMPAIGNS[hit.dataset.campaign]);
  else if ((hit = at("[data-creative]"))) creativeDrawer(CREATIVES[hit.dataset.creative]);
  else if ((hit = at("[data-user]"))) userDrawer(USERS[hit.dataset.user]);
  else if ((hit = at("[data-role-edit]"))) roleDrawer(hit.dataset.roleEdit);
  else if (at("#more")) filterDrawer();
  else if (at("#menu")) {
    $("#overlay").innerHTML = `<div class="scrim" data-close></div>`;
    $(".side").classList.add("open");
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeOverlay();
  if ((event.key === "Enter" || event.key === " ") && event.target.matches(".open")) {
    event.preventDefault();
    event.target.click();
  }
});
document.addEventListener("change", (event) => {
  const { id, value } = event.target;
  if (id === "role") {
    state.role = value;
    closeOverlay();
    render();
  } else if (id === "set-pick") location.hash = `#/settings/${value}`;
  else if (id === "label-select") {
    state.label = value;
    render();
  } else if (/^(app|os|range)(-m)?$/.test(id)) {
    state[id.replace("-m", "")] = value;
    render();
  } else if (id === "role-of") {
    event.target.dataset.touched = "";
    markDirty();
  }
});
document.addEventListener("input", (event) => {
  if (event.target.id === "q") {
    state.q = event.target.value;
    render();
    const input = $("#q");
    input.focus();
    input.setSelectionRange(state.q.length, state.q.length);
  } else if (event.target.id === "user-q") {
    const q = event.target.value.toLowerCase();
    $$("[data-user]").forEach((row) => (row.style.display = row.dataset.find.includes(q) ? "" : "none"));
  }
});
document.addEventListener("submit", (event) => {
  event.preventDefault();
  location.hash = "#/overview";
});
window.addEventListener("hashchange", () => {
  $("#overlay").innerHTML = "";
  $("#root").inert = false;
  Object.assign(state, { label: "", q: "" });
  render();
});
window.matchMedia("(max-width: 639px)").addEventListener("change", render);
render();
