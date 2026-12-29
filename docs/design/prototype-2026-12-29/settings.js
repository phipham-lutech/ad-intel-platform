"use strict";

const SETTINGS = [
  [
    "Nguồn dữ liệu",
    [
      ["connections", "Kết nối", "plug", 2],
      ["apps", "Apps & mapping", "blocks", 2],
      ["naming", "Naming Convention", "tag", 2],
    ],
  ],
  [
    "Cách tính",
    [
      ["formula", "Formula Version", "scale", 2],
      ["fx", "Tỷ giá FX", "coins", 2],
      ["ai", "Mô hình AI", "bot", 2],
    ],
  ],
  [
    "Con người",
    [
      ["users", "Users", "user", 1],
      ["teams", "Nhóm", "users", 1],
      ["roles", "Roles", "layers", 2],
    ],
  ],
  [
    "Hệ thống",
    [
      ["security", "Bảo mật", "shield", 3],
      ["audit", "Audit", "scroll-text", 3],
      ["api-keys", "API keys", "key-round", 3],
    ],
  ],
];
const settingsFor = (role) =>
  SETTINGS.map(([name, items]) => [name, items.filter(([, , , need]) => RANK[role] >= need)]).filter(
    ([, items]) => items.length,
  );

const ROLE_KEYS = ["operator", "leader", "branch", "system"];
const rung = (role) =>
  `<span class="rung" aria-hidden="true">${ROLE_KEYS.map((_, n) => `<i class="${n <= RANK[role] ? "on" : ""}"></i>`).join("")}</span>`;
const roleChip = (role) => `<span class="role-chip">${rung(role)}${ROLES[role].name}</span>`;
const paneHead = (title, text, end = "") =>
  `<div class="pane-head"><div><h2>${title}</h2><p>${text}</p></div><span class="end">${end}</span></div>`;
const canEdit = (user) =>
  RANK[state.role] === 3 ||
  (state.role === "branch" && user.role !== "system") ||
  (state.role === "leader" && user.role === "operator" && user.team === "Puzzle");
const visibleUsers = () =>
  state.role === "leader" ? USERS.filter((u) => u.role === "operator" && u.team === "Puzzle") : USERS;

function usersPane() {
  const rows = visibleUsers();
  const add =
    RANK[state.role] >= 2
      ? `<button class="btn primary" type="button" data-toast="Mở form thêm user">${icon("plus", true)}Thêm user</button>`
      : "";
  const text =
    state.role === "leader"
      ? "Operator trong nhóm Puzzle do bạn cùng dẫn dắt"
      : `${rows.length} người đang có tài khoản`;
  const appsOf = (user) =>
    user.role === "system" ? "Mọi App" : user.apps.length === 1 ? APPS[user.apps[0]].name : `${user.apps.length} App`;
  return (
    paneHead(
      "Users",
      text,
      `<label class="search">${icon("search", true)}<input type="search" id="user-q" placeholder="Tìm tên hoặc email" aria-label="Tìm tên hoặc email" /></label>${add}`,
    ) +
    evenTable(
      "Users",
      [
        ["Người dùng", "", "minmax(180px, 480px)"],
        ["Role"],
        ["Nhóm", "wide"],
        ["Phạm vi App", "wide"],
        ["Trạng thái", "wide"],
        ["Hoạt động", "late"],
      ],
      rows.map((u) => ({
        open: true,
        attrs: `data-user="${u.id}" data-find="${`${u.name} ${u.email}`.toLowerCase()}"`,
        cells: [
          person(u),
          roleChip(u.role),
          u.team ? `<span class="chip plain">${u.team}</span>` : `<span class="muted">—</span>`,
          appsOf(u),
          u.status === "active" ? "Đang dùng" : `<span class="chip warn">${icon("lock", true)}Khóa tạm</span>`,
          `<span class="muted">${u.seen}</span>`,
        ],
      })),
    )
  );
}

function teamsPane() {
  const lead = state.role === "leader";
  const names = lead ? ["Puzzle"] : TEAMS;
  const list = (rows) => `<ul class="people">${rows.map((u) => `<li>${person(u)}</li>`).join("")}</ul>`;
  const loose = USERS.filter((u) => u.role === "operator" && !u.team);
  const add = lead
    ? ""
    : `<button class="btn primary" type="button" data-toast="Mở form tạo nhóm">${icon("plus", true)}Tạo nhóm</button>`;
  return (
    paneHead("Nhóm", "Các Leader trong một nhóm cùng quản lý Operator của nhóm đó", add) +
    names
      .map((name) => {
        const leaders = USERS.filter((u) => u.team === name && u.role === "leader");
        const members = USERS.filter((u) => u.team === name && u.role === "operator");
        return `<section class="team"><header><h3>${name}</h3>${lead ? "" : `<button class="btn sm" type="button" data-toast="Mở form sửa nhóm ${name}">${icon("pencil", true)}Sửa nhóm</button>`}</header>
      <div class="team-cols"><div><h4>${leaders.length} Leader</h4>${list(leaders)}</div><div><h4>${members.length} Operator</h4>${list(members)}</div></div></section>`;
      })
      .join("") +
    (lead
      ? ""
      : `<section><div class="section-head"><h2>Chưa vào nhóm</h2><span class="chip warn">${loose.length}</span></div>
    <ul class="people loose">${loose.map((u) => `<li>${person(u)}</li>`).join("")}</ul></section>`)
  );
}

function areaSummary(role, row) {
  const cells = [
    ["Xem", row[2]],
    ["Tạo", row[3]],
    ["Sửa", row[4]],
    ["Xóa", row[5]],
    ["Quản lý", row[6]],
    ...row[7],
  ].filter(([, need]) => need);
  const have = cells.filter(([, need]) => roleHas(role, need));
  if (!have.length) return `<span class="muted" title="Không có quyền">—</span>`;
  if (have.length === cells.length) return `<span class="yes">${icon("check", true)}Đầy đủ</span>`;
  return `<span class="part">${have.map(([name]) => name).join(", ")}</span>`;
}

function rolesPane() {
  const colors = [
    ["#d6ecff", "#101a3a"],
    ["#74c4fc", "#101a3a"],
    ["#2f5dc4", "#fff"],
    ["#1e3f86", "#fff"],
  ];
  const ladder = ROLE_KEYS.map(
    (
      key,
      n,
    ) => `<button type="button" data-role-edit="${key}" style="--c:${colors[n][0]};--t:${colors[n][1]};min-height:${152 + n * 26}px">
    <b>${ROLES[key].name}</b><span>${ROLES[key].desc}</span><span class="people-count">${icon("users", true)}${ROLES[key].users} user</span></button>`,
  ).join("");
  return (
    paneHead(
      "Roles",
      "Role ở bậc cao hơn có mọi quyền của bậc dưới",
      `<button class="btn primary" type="button" data-toast="Mở form tạo role">${icon("plus", true)}Tạo role</button>`,
    ) +
    `<div class="ladder">${ladder}</div><section><div class="section-head"><h2>So sánh quyền</h2></div><div class="table-wrap"><table class="compare">
    <thead><tr><th>Khu vực</th>${ROLE_KEYS.map((key) => `<th>${ROLES[key].name}</th>`).join("")}</tr></thead>
    <tbody>${PERMS.map((row) => `<tr><td>${row[1]}</td>${ROLE_KEYS.map((key) => `<td>${areaSummary(key, row)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`
  );
}

// base: the role whose permissions are shown. A box is locked when the person using the app lacks that permission.
function matrix(base, fixed) {
  const box = (need, name) => {
    if (!need) return "";
    const on = roleHas(base, need);
    const locked = fixed || !roleHas(state.role, need);
    const title = fixed ? "Quyền cố định của System Admin" : locked ? "Bạn không có quyền này nên không thể cấp" : name;
    return `<button type="button" role="checkbox" class="box" aria-checked="${on}" data-base="${on}" aria-label="${name}" title="${title}"${locked ? " disabled" : ""}>${icon(locked && !on ? "lock" : "check", true)}</button>`;
  };
  const actions = ["Xem", "Tạo", "Sửa", "Xóa", "Quản lý"];
  return `<div class="table-wrap"><table class="compare matrix"><thead><tr><th>Khu vực</th>${actions.map((a) => `<th>${a}</th>`).join("")}<th>Quyền khác</th></tr></thead>
    <tbody>${PERMS.map(
      (
        row,
      ) => `<tr><td>${row[1]}</td>${actions.map((a, i) => `<td data-action="${a}">${box(row[i + 2], `${a} ${row[1]}`)}</td>`).join("")}
    <td><span class="extras">${row[7].map(([name, need]) => `<label>${box(need, `${name}, ${row[1]}`)}${name}</label>`).join("")}</span></td></tr>`,
    ).join("")}</tbody></table></div>`;
}
const matrixLegend = `<div class="legend"><span><i style="--c:var(--primary)"></i>Theo role</span><span><i style="--c:var(--good)"></i>Thêm riêng</span>
  <span><i class="hollow"></i>Bớt riêng</span><span>${icon("lock", true)}Bạn không có quyền này nên không thể cấp</span></div>`;

function userDrawer(user) {
  const edit = canEdit(user);
  const owned = state.role === "leader" ? ["bj", "sm"] : Object.keys(APPS);
  const roleField =
    RANK[state.role] >= 2 && edit
      ? `<div class="field">Role${select(
          "role-of",
          "Role",
          ROLE_KEYS.filter((k) => RANK[k] <= RANK[state.role]).map((k) => [k, ROLES[k].name]),
          user.role,
        )}</div>`
      : `<div class="field">Role<span style="height:38px;display:flex;align-items:center">${roleChip(user.role)}</span></div>`;
  openDrawer({
    wide: true,
    title: user.name,
    lead: avatar(user, true),
    sub: user.email,
    content: `<div class="two">${roleField}<div class="field">Nhóm<span style="height:38px;display:flex;align-items:center;font-weight:400">${user.team ?? "Chưa vào nhóm"}</span></div></div>
      <section><h3>Phạm vi App</h3><div class="pickers">${Object.entries(APPS)
        .map(([key, app]) => {
          const free = edit && owned.includes(key) && user.role !== "system";
          return `<button type="button" data-app-pick aria-pressed="${user.role === "system" || user.apps.includes(key)}"${free ? "" : ` disabled title="Ngoài phạm vi App của bạn"`}>${icon("check", true)}${app.name}</button>`;
        })
        .join("")}</div></section>
      <section><h3>Quyền</h3>${matrix(user.role, !edit || user.role === "system")}<div style="margin-top:12px">${matrixLegend}</div></section>`,
    footer: edit
      ? `<span class="muted" id="dirty">Chưa có thay đổi</span><button class="btn" type="button" data-close>Hủy</button>
      <button class="btn primary" type="button" id="save" disabled>Lưu</button>`
      : `<span class="muted">Bạn chỉ có quyền xem tài khoản này.</span><button class="btn" type="button" data-close>Đóng</button>`,
  });
}

function roleDrawer(key) {
  const role = ROLES[key];
  const fixed = key === "system" || RANK[state.role] < 2;
  openDrawer({
    wide: true,
    title: role.name,
    sub: `${role.users} user đang giữ role này`,
    content: `<dl class="facts-grid"><div><dt>Quản lý được</dt><dd style="font-size:14px;font-weight:600">${role.reach}</dd></div>
      <div><dt>Số quyền</dt><dd class="num" style="font-size:14px;font-weight:600">${role.total}/31</dd></div>
      <div><dt>Bắt buộc 2FA</dt><dd><button type="button" class="switch" role="switch" aria-checked="${key === "system"}" aria-label="Bắt buộc 2FA"
        ${key === "system" && state.role !== "system" ? "disabled" : ""}></button></dd></div></dl>
      <section><h3>Quyền mặc định</h3>${key === "system" ? `<p class="note" style="margin-bottom:12px">${icon("info", true)}Role này luôn có mọi quyền. Chỉ đổi được việc bắt buộc 2FA.</p>` : ""}${matrix(key, fixed)}</section>`,
    footer: `<span class="muted" id="dirty">Chưa có thay đổi</span><button class="btn" type="button" data-close>Hủy</button><button class="btn primary" type="button" id="save" disabled>Lưu</button>`,
  });
}

function connectionsPane() {
  return (
    paneHead(
      "Kết nối",
      "Tài khoản để lấy dữ liệu từ các Ad Platform và Adjust",
      `<button class="btn primary" type="button" data-toast="Mở form thêm kết nối">${icon("plus", true)}Thêm kết nối</button>`,
    ) +
    `<ul class="rows">${CONNECTIONS.map(
      ([
        name,
        account,
        scope,
        status,
        checked,
      ]) => `<li><span class="mark">${icon("plug")}</span><div><b>${name}</b><small>${account}, ${scope}</small></div>
      <span class="end"><small>${checked}</small>${status === "ok" ? `<span class="chip good">${icon("check", true)}Hoạt động</span>` : `<span class="chip bad">${icon("triangle-alert", true)}Lỗi</span>`}
      <button class="btn sm" type="button" data-toast="Mở form thay key ${name}">${status === "ok" ? "Quản lý" : "Thay key"}</button></span></li>`,
    ).join("")}</ul>`
  );
}

function securityPane() {
  const rows = [
    [
      "Bắt buộc 2FA cho mọi người",
      "Người chưa bật sẽ phải thiết lập ở lần đăng nhập tới",
      `<button type="button" class="switch" role="switch" aria-checked="true" aria-label="Bắt buộc 2FA"></button>`,
    ],
    [
      "Thời gian session",
      "Tự đăng xuất khi không hoạt động",
      select(
        "ttl",
        "Thời gian session",
        [
          ["8", "8 giờ"],
          ["24", "24 giờ"],
        ],
        "8",
      ),
    ],
    [
      "Khóa tài khoản khi đăng nhập sai",
      "Khóa tạm 15 phút",
      select(
        "tries",
        "Số lần sai",
        [
          ["5", "Sau 5 lần"],
          ["10", "Sau 10 lần"],
        ],
        "5",
      ),
    ],
  ];
  return (
    paneHead("Bảo mật", "Áp dụng cho mọi tài khoản") +
    `<ul class="rows">${rows.map(([name, hint, control]) => `<li><div><b>${name}</b><small>${hint}</small></div><span class="end">${control}</span></li>`).join("")}</ul>`
  );
}

function auditPane() {
  const rows = [
    [3, "Thêm quyền Duyệt Insight cho Trần Minh", "Users", "Hôm nay 11:42"],
    [2, "Tạo nhóm Fitness", "Nhóm", "Hôm nay 10:05"],
    [0, "Thay key Meta Ads", "Kết nối", "Hôm qua 16:20"],
    [1, "Đổi ngưỡng Gate Installs từ 300 thành 400", "Formula Version", "27/12 09:31"],
  ];
  return (
    paneHead("Audit", "Ai đã đổi gì, vào lúc nào") +
    evenTable(
      "Audit",
      [["Người thực hiện", "", "minmax(180px, 280px)"], ["Thay đổi"], ["Khu vực", "mid wide"], ["Thời điểm", "wide"]],
      rows.map(([id, what, area, when]) => ({
        cells: [person(USERS[id]), what, area, `<span class="muted">${when}</span>`],
      })),
    )
  );
}

const SAME_LAYOUT = {
  apps: ["Apps & mapping", "Danh mục App, Adjust app token và Campaign chưa gán App", "Bảng"],
  naming: ["Naming Convention", "Quy ước đặt tên để tách Creative Attribute", "Danh sách hàng"],
  formula: ["Formula Version", "Trọng số và ngưỡng Gate; mỗi lần đổi tạo một version mới", "Danh sách hàng"],
  fx: ["Tỷ giá FX", "Tỷ giá quy đổi theo ngày và ghi đè thủ công", "Bảng"],
  ai: ["Mô hình AI", "Provider, model và fallback cho từng việc AI làm", "Danh sách hàng"],
  "api-keys": ["API keys", "Key để hệ thống khác đọc dữ liệu", "Bảng"],
};
function plainPane(key) {
  const [title, text, kind] = SAME_LAYOUT[key];
  const like = kind === "Bảng" ? "Users hoặc Audit" : "Kết nối hoặc Bảo mật";
  return (
    paneHead(title, text) +
    `<div class="empty"><b>Chưa dựng trong prototype</b>Màn này dùng cùng bố cục với ${like}.</div>`
  );
}

function settingsPage(section) {
  const groups = settingsFor(state.role);
  const allowed = groups.flatMap(([, items]) => items.map(([key]) => key));
  const current = allowed.includes(section) ? section : allowed[0];
  const panes = {
    users: usersPane,
    teams: teamsPane,
    roles: rolesPane,
    connections: connectionsPane,
    security: securityPane,
    audit: auditPane,
  };
  const nav = groups
    .map(
      ([name, items]) =>
        `<div><h2>${name}</h2>${items.map(([key, text, glyph]) => `<a href="#/settings/${key}"${key === current ? ` aria-current="page"` : ""}>${icon(glyph)}${text}</a>`).join("")}</div>`,
    )
    .join("");
  const pick = select(
    "set-pick",
    "Mục cài đặt",
    groups.flatMap(([, items]) => items.map(([key, text]) => [key, text])),
    current,
  );
  return `<div class="settings"><nav aria-label="Cài đặt">${nav}</nav><div class="pane"><div class="set-pick">${pick}</div>${panes[current] ? panes[current]() : plainPane(current)}</div></div>`;
}

function loginPage() {
  const heights = [2, 3, 2, 4, 3, 5, 4, 6, 7];
  const colors = ["#74c4fc", "#4a8cf3", "#1e3f86", "#ffc83d", "#ffffff"];
  const tone = (c, r) =>
    c === 8 && r === 0 ? colors[3] : c === 5 && r === 0 ? colors[4] : colors[(c * 2 + r * 3) % 3];
  const skyline = heights
    .map((h, c) => `<div>${Array.from({ length: h }, (_, r) => `<i style="--c:${tone(c, r)}"></i>`).join("")}</div>`)
    .join("");
  return `<main class="login"><section class="scene"><div class="brand">${LOGO}<span><b>LUTECH</b>Ads Analytics</span></div>
    <h1>Biết quảng cáo nào đang có lãi.</h1><div class="skyline" aria-hidden="true">${skyline}</div></section>
    <form id="login"><div><h2>Đăng nhập</h2><p class="muted">Dùng tài khoản Lutech của bạn.</p></div>
    <label class="field">Email<input type="email" autocomplete="off" placeholder="ten@example.com" /></label>
    <label class="field">Mật khẩu<input type="password" autocomplete="off" /></label>
    <button class="btn primary" type="submit">Đăng nhập</button><p class="muted small">Prototype: bấm Đăng nhập để vào thẳng, không cần điền.</p></form></main>`;
}
