"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const icon = (name, small = false) =>
  `<svg class="i${small ? " s" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const LOGO = `<svg viewBox="0 -5 132 132" aria-hidden="true"><rect x="36" width="32" height="38" fill="#74C4FC"/>
  <rect y="42" width="32" height="38" fill="#2F5DC4"/><rect x="36" y="42" width="64" height="38" fill="#4A8CF3"/>
  <rect x="36" y="84" width="96" height="38" fill="#2F5DC4"/></svg>`;

const whole = new Intl.NumberFormat("vi-VN");
const cents = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value) => `$${whole.format(value)}`;
const money2 = (value) => `$${cents.format(value)}`;
const lift = (value) => `${String(value).replace(".", ",")}x`;
const PENDING = `<span class="muted" title="Pending: chưa đủ 7 ngày để tính">—</span>`;
const percent = (value) => (value === null ? PENDING : `${String(value).replace(".", ",")}%`);

const AVATAR_COLORS = ["#ffc83d", "#74c4fc", "#3dd6a3", "#ff9ccb", "#ffa28f", "#b9a6ff"];
const initials = (name) =>
  name
    .split(" ")
    .map((word) => word[0])
    .slice(-2)
    .join("");
const avatar = (user, large = false) =>
  `<span class="avatar${large ? " lg" : ""}" style="--c:${AVATAR_COLORS[user.id % 6]}" aria-hidden="true">${initials(user.name)}</span>`;
const person = (user) =>
  `<span class="person">${avatar(user)}<span><b>${user.name}</b><small>${user.email}</small></span></span>`;

const label = (key) => `<span class="label ${key}">${LABELS[key]}</span>`;
const platform = (key) => `<span class="plat" style="--c:${PLATFORMS[key].color}">${PLATFORMS[key].name}</span>`;
const steps = (filled) =>
  `<span class="steps" aria-hidden="true">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= filled ? "on" : ""}"></i>`).join("")}</span>`;
const score = (value) =>
  value === null
    ? `<span class="muted" title="Chưa có Evaluation">—</span>`
    : `<span class="score num">${steps(Math.max(1, Math.ceil(value / 20)))}${value}</span>`;
const GATE_STATE = { p: "đạt", f: "chưa đạt", n: "chưa tính" };
function gates(value) {
  const text = GATES.map((name, i) => `${name} ${GATE_STATE[value[i]]}`).join(", ");
  return `<span class="gates" role="img" aria-label="${text}" title="${text}">${[...value].map((g) => `<i class="${g}"></i>`).join("")}</span>`;
}
const passed = (value) => [...value].filter((g) => g === "p").length;

const select = (id, name, options, value) =>
  `<span class="select"><select id="${id}" aria-label="${name}">${options
    .map(([key, text]) => `<option value="${key}"${key === value ? " selected" : ""}>${text}</option>`)
    .join("")}</select>${icon("chevron-down", true)}</span>`;
const segment = (name, options, value) =>
  `<span class="seg" role="group" aria-label="${name}">${options
    .map(([key, text]) => `<button type="button" data-seg="${key}" aria-pressed="${key === value}">${text}</button>`)
    .join("")}</span>`;

// columns: [title, classes, track]. Classes: r for numbers; late, mid and wide leave the table below 1280, 1024 and 640px.
// rows: { cells, attrs, open }.
function evenTable(caption, columns, rows) {
  const tracks = columns.map(([, , track]) => track || "max-content").join(" ");
  const keep = (gone) => columns.filter(([, kind = ""]) => !kind.split(" ").some((k) => gone.includes(k)));
  const at = (gone) =>
    keep(gone)
      .map(([, , track]) => track || "max-content")
      .join(" ");
  const small = keep(["late", "mid", "wide"])
    .map((_, i) => (i ? "minmax(0, max-content)" : "minmax(142px, 1fr)"))
    .join(" ");
  const cell = (html, i, role) => `<span role="${role}" class="${columns[i][1] || ""}">${html}</span>`;
  const head = columns.map(([title], i) => cell(title, i, "columnheader")).join("");
  const body = rows
    .map(({ cells, attrs = "", open }) => {
      const inner = cells.map((html, i) => cell(html, i, "cell")).join("");
      return `<div role="row" ${attrs}${open ? ` tabindex="0" class="open"` : ""}>${inner}</div>`;
    })
    .join("");
  return `<div class="table-wrap"><div class="even" role="table" aria-label="${caption}"
    style="--cols:${tracks};--cols-l:${at(["late"])};--cols-m:${at(["late", "mid"])};--cols-s:${small}"><div role="row" class="head">${head}</div>${body}</div></div>`;
}

let toastTimer = 0;
function toast(text) {
  const node = $("#toast");
  node.textContent = text;
  node.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("on"), 2200);
}

let returnFocus = null;
function openDrawer({ title, lead = "", sub = "", content, footer = "", wide = false }) {
  returnFocus = document.activeElement;
  $("#overlay").innerHTML = `<div class="scrim" data-close></div>
    <section class="drawer${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${title}">
      <header>${lead}<div><h2>${title}</h2><div class="muted small">${sub}</div></div>
        <button class="icon-btn" type="button" data-close aria-label="Đóng">${icon("x")}</button></header>
      <div class="content">${content}</div>${footer ? `<footer>${footer}</footer>` : ""}</section>`;
  $("#root").inert = true;
  $(".drawer .icon-btn").focus();
}
function closeOverlay() {
  $("#overlay").innerHTML = "";
  $("#root").inert = false;
  $(".side")?.classList.remove("open");
  returnFocus?.focus?.();
}

// Creative artwork made of the same blocks as the logo, one scene per App.
function artwork(creative) {
  const palettes = {
    gems: ["#2547e8", "#ffc83d", "#ff7a68", "#3dd6a3", "#74c4fc"],
    tubes: ["#1e3f86", "#ff9ccb", "#3dd6a3", "#ffc83d", "#74c4fc"],
    rings: ["#ffc83d", "#ff7a68", "#2547e8", "#fff6dd", "#101a3a"],
  };
  const art = APPS[creative.app].art;
  const colors = palettes[art];
  const shift = creative.id;
  const ground = [colors[0], "#101a3a", colors[4], colors[1]][shift % 4];
  const pick = (n) => {
    const usable = colors.filter((c) => c !== ground);
    return usable[(n * 7 + shift * 3 + ((n * n) % 5)) % usable.length];
  };
  let shapes = "";
  if (art === "gems") {
    const top = 24 + (shift % 3) * 8;
    for (let n = 0; n < 20; n += 1) {
      if ((n + shift) % 7 === 0 && n < 10) continue;
      const x = 11 + (n % 4) * 20;
      const y = top + Math.floor(n / 4) * 20;
      shapes += `<rect x="${x}" y="${y}" width="18" height="18" rx="4" fill="${pick(n)}"/>`;
    }
  } else if (art === "tubes") {
    for (let t = 0; t < 3; t += 1) {
      const x = 13 + t * 27;
      shapes += `<rect x="${x}" y="46" width="20" height="78" rx="9" fill="#fff" fill-opacity=".28"/>`;
      const height = 2 + ((t + shift) % 3);
      for (let b = 0; b < height; b += 1)
        shapes += `<rect x="${x + 3}" y="${106 - b * 17}" width="14" height="15" rx="4" fill="${pick(t * 5 + b)}"/>`;
    }
  } else {
    const at = 62 + (shift % 3) * 8;
    [38, 27, 16].forEach((r, n) => {
      const c = 2 * Math.PI * r;
      shapes += `<circle cx="50" cy="${at}" r="${r}" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="8"/>
        <circle cx="50" cy="${at}" r="${r}" fill="none" stroke="${pick(n)}" stroke-width="8" stroke-linecap="round"
        stroke-dasharray="${c * (0.8 - n * 0.17)} ${c}" transform="rotate(-90 50 ${at})"/>`;
    });
  }
  return `<svg class="art" viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="100" height="150" fill="${ground}"/>${shapes}</svg>`;
}
