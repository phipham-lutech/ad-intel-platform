"use strict";

const inScope = (row) => (!state.app || row.app === state.app) && (!state.os || !row.os || row.os === state.os);

function shareBricks(value, color) {
  const on = Math.round(value / 5);
  return `<span class="bricks" style="--c:${color}" aria-hidden="true">${Array.from({ length: 20 }, (_, n) => `<i class="${n < on ? "on" : ""}"></i>`).join("")}</span>`;
}

function trendChart() {
  // On a phone the drawing gets its own size, so that its text is not scaled down.
  const phone = window.innerWidth < 640;
  const width = phone ? 366 : 760;
  const left = phone ? 38 : 44;
  const right = width - 6;
  const slot = (right - left) / DAILY.length;
  const center = (i) => left + slot * (i + 0.5);
  const y = (roas) => 212 - ((roas - 40) / 70) * 196;
  const settled = DAILY.map((day, i) => ({ ...day, i })).filter((day) => day.roas !== null);
  const line = settled.map((day) => `${center(day.i)},${y(day.roas)}`).join(" ");
  const last = settled.at(-1);
  const pendingFrom = left + slot * settled.length;
  const grid = [50, 75, 100]
    .map(
      (v) => `<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 100 ? "#56627f" : "#e3e9f7"}"
      ${v === 100 ? `stroke-dasharray="5 4"` : ""}/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`,
    )
    .join("");
  const roas = `<svg viewBox="0 0 ${width} 222" role="img" aria-label="ROAS D7 tăng từ 58% ngày 16/12 lên 91% ngày 26/12">
    <rect x="${pendingFrom}" y="6" width="${right - pendingFrom}" height="210" rx="8" fill="#f4f7ff"/>${grid}
    <text x="${left + 4}" y="${y(100) - 8}">Break-even</text>
    <text x="${(pendingFrom + right) / 2}" y="${y(62)}" text-anchor="middle">Pending</text>
    <polyline points="${line}" fill="none" stroke="#2547e8" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${settled.map((day) => `<rect x="${center(day.i) - 4}" y="${y(day.roas) - 4}" width="8" height="8" rx="2" fill="#2547e8" stroke="#fff" stroke-width="1.5"/>`).join("")}
    <text class="strong" x="${center(last.i)}" y="${y(last.roas) + 22}" text-anchor="middle">${last.roas}%</text></svg>`;

  // One block is $2k; the top block is cut to the exact value.
  const base = 168;
  const unit = 18.5;
  const bar = phone ? 16 : 30;
  const every = phone ? 4 : 2;
  const bars = DAILY.map((day, i) => {
    const full = day.spend / 2;
    let out = "";
    for (let n = 0; n < Math.ceil(full); n += 1) {
      const h = Math.min(1, full - n) * unit;
      out += `<rect x="${center(i) - bar / 2}" y="${base - n * unit - h}" width="${bar}" height="${Math.max(h - 2, 1.5)}" rx="3" fill="#4d8bf3"/>`;
    }
    return `${out}<text x="${center(i)}" y="${base + 20}" text-anchor="middle">${i % every === 1 ? day.date : ""}</text>`;
  }).join("");
  const scale = [0, 8, 16]
    .map(
      (v) => `<text x="${left - 8}" y="${base - (v / 2) * unit + 4}" text-anchor="end">$${v}k</text>
      <line x1="${left}" x2="${right}" y1="${base - (v / 2) * unit}" y2="${base - (v / 2) * unit}" stroke="#e3e9f7"/>`,
    )
    .join("");
  const spend = `<svg viewBox="0 0 ${width} 194" role="img" aria-label="Spend theo ngày, cao nhất 15.300 USD ngày 25/12">${scale}${bars}</svg>`;
  return `<div class="chart" id="trend" data-left="${left / width}" data-right="${right / width}">
    <p class="pane-title">ROAS D7</p>${roas}
    <p class="pane-title second">Spend<span>Mỗi khối là $2k</span></p>${spend}</div>`;
}

function bindTrend() {
  const chart = $("#trend");
  if (!chart) return;
  chart.addEventListener("pointermove", (event) => {
    const box = chart.getBoundingClientRect();
    const from = box.width * chart.dataset.left;
    const slot = (box.width * chart.dataset.right - from) / DAILY.length;
    const i = Math.floor((event.clientX - box.left - from) / slot);
    $(".tip", chart)?.remove();
    if (!DAILY[i]) return;
    const day = DAILY[i];
    const x = from + slot * (i + 0.5);
    chart.insertAdjacentHTML(
      "beforeend",
      `<div class="tip num" style="top:40px;${i > 8 ? `right:${box.width - x + 14}px` : `left:${x + 14}px`}"><b>${day.date}</b>
        ROAS D7 ${day.roas === null ? "Pending" : `${day.roas}%`}<br>Spend ${money(day.spend * 1000)}</div>`,
    );
  });
  chart.addEventListener("pointerleave", () => $(".tip", chart)?.remove());
}

function overviewPage() {
  const kpis = [
    ["Spend", "$168.840", `<b>+12,4%</b> so với kỳ trước`],
    ["Installs", "131.906", `<b>+9,1%</b>`],
    ["CPI", "$1,28", `<b>−3,0%</b>`],
    ["ROAS D7", "82%", `<b>+7 điểm</b>`],
    ["Winner", "4", `<b>+2</b> trong 14 ngày`],
    ["Data Trust", "96", "Đạt ngưỡng 90"],
  ];
  const shares = [
    ["meta", 52, 87797],
    ["tiktok", 31, 52340],
    ["google", 17, 28703],
  ];
  return `<div class="body"><dl class="kpis">${kpis
    .map(
      ([name, value, delta]) =>
        `<div class="kpi"><dt>${name}</dt><dd class="num">${value}</dd><span class="delta">${delta}</span></div>`,
    )
    .join("")}</dl>
    <div class="overview"><section><div class="section-head"><h2>Hiệu quả theo ngày</h2></div>${trendChart()}</section>
    <aside><section><div class="section-head"><h2>Spend theo nền tảng</h2></div><div class="shares">${shares
      .map(
        ([key, value, spend]) => `<div class="share">${platform(key)}<span class="num"><b>${value}%</b>
        <span class="muted">${money(spend)}</span></span>${shareBricks(value, PLATFORMS[key].color)}</div>`,
      )
      .join("")}</div></section>
    <section><div class="section-head"><h2>Label vừa đổi</h2><a class="end btn quiet sm" href="#/campaigns">Xem Campaign</a></div>
      <ul class="changes">${LABEL_CHANGES.map(
        ([name, level, from, to, day]) => `<li><b title="${name}">${name}</b>
        <span class="muted small">${day}</span><span class="move"><span class="muted small">${level}</span>
        ${label(from)}${icon("arrow-right", true)}${label(to)}</span></li>`,
      ).join("")}</ul></section></aside></div></div>`;
}

const labelCounts = (rows) => [
  ["", `Tất cả <small>${rows.length}</small>`],
  ...Object.entries(LABELS).map(([key, name]) => [
    key,
    `${name} <small>${rows.filter((r) => r.label === key).length}</small>`,
  ]),
];
const noRows = `<div class="empty"><b>Không có kết quả</b>Thử từ khóa khác hoặc bỏ bớt bộ lọc.<br>
  <button class="btn" type="button" data-clear>Bỏ bộ lọc</button></div>`;

function labelTools(rows, placeholder, end = "") {
  const plain = labelCounts(rows).map(([key, text]) => [key, text.replace(/<\/?small>/g, "")]);
  return `<div class="tools"><label class="search">${icon("search", true)}<input id="q" type="search" placeholder="${placeholder}"
    aria-label="${placeholder}" value="${state.q}" /></label>${segment("Label", labelCounts(rows), state.label).replace("seg", "seg labels")}
    <span class="only-small">${select("label-select", "Label", plain, state.label)}</span><span class="end">${end}</span></div>`;
}
const matching = (rows) =>
  rows.filter((r) => (!state.label || r.label === state.label) && r.name.toLowerCase().includes(state.q.toLowerCase()));

function campaignsPage() {
  const rows = CAMPAIGNS.filter(inScope);
  const shown = matching(rows);
  const columns = [
    ["Campaign", "", "minmax(180px, 480px)"],
    ["Nền tảng", "wide"],
    ["Spend", "r"],
    ["CPI", "r mid"],
    ["ROAS D7", "r wide"],
    ["Score", "r wide"],
    ["Opportunity", "r mid"],
    ["Gates", "mid"],
    ["Label"],
  ];
  const table = evenTable(
    "Campaign",
    columns,
    shown.map((c) => ({
      open: true,
      attrs: `data-campaign="${c.id}"`,
      cells: [
        `<span class="name"><b title="${c.name}">${c.name}</b><small>${APPS[c.app].name}</small></span>`,
        `<span class="name">${platform(c.platform)}<small>${c.os}</small></span>`,
        money(c.spend),
        money2(c.cpi),
        percent(c.roas),
        score(c.score),
        c.opp ?? `<span class="muted">—</span>`,
        gates(c.gates),
        label(c.label),
      ],
    })),
  );
  return `<div class="body stack">${labelTools(rows, "Tìm Campaign")}${shown.length ? table : noRows}</div>`;
}

function campaignDrawer(c) {
  const actual = [
    ["14 ngày", "7 ngày"],
    [money(c.spend), "$1.000"],
    [whole.format(Math.round(c.spend / c.cpi)), "400"],
    ["96", "90"],
    [null, "68%"],
  ];
  openDrawer({
    title: c.name,
    sub: `${APPS[c.app].name}, ${PLATFORMS[c.platform].name}, ${c.os}`,
    content: `<dl class="facts-grid num">${[
      ["Label", label(c.label)],
      ["Score", score(c.score)],
      ["Opportunity", c.opp ?? "—"],
      ["Spend", money(c.spend)],
      ["CPI", money2(c.cpi)],
      ["ROAS D7", percent(c.roas)],
    ]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join("")}</dl>
      <section><h3>Gates: ${passed(c.gates)}/5 đạt</h3><ul class="gate-list">${GATES.map((name, i) => {
        const g = c.gates[i];
        const text = g === "n" ? "Chưa tính" : `${g === "f" ? "Chưa đạt" : "Đạt"}`;
        return `<li><span class="gates"><i class="${g}"></i></span><b>${name}</b><span class="num ${g === "f" ? "" : "muted"}">${text}${
          g === "p" && actual[i][0]
            ? `, thực tế ${actual[i][0]}, ngưỡng ${actual[i][1]}`
            : g !== "n"
              ? `, ngưỡng ${actual[i][1]}`
              : ""
        }</span></li>`;
      }).join("")}</ul></section>
      <section><h3>Creative đang chạy</h3>${CREATIVES.filter((x) => x.app === c.app)
        .slice(0, 3)
        .map(
          (x) => `<div class="person"
        style="padding:7px 0"><span class="thumb">${artwork(x)}</span><span><b>${x.name}</b><small>${KINDS[x.kind]}, Spend ${money(x.spend)}</small></span></div>`,
        )
        .join("")}</section>`,
    footer: `<button class="btn primary" type="button" data-toast="Đã gửi yêu cầu Recommendation">${icon("sparkles", true)}Yêu cầu Recommendation</button>`,
  });
}

function creativesPage() {
  const rows = CREATIVES.filter(inScope);
  const shown = matching(rows);
  const view = segment(
    "Kiểu xem",
    [
      ["grid", `${icon("layout-grid", true)}Lưới`],
      ["list", `${icon("list", true)}Bảng`],
    ],
    state.view,
  );
  const grid = `<div class="grid">${shown
    .map(
      (c) => `<button type="button" class="creative" data-creative="${c.id}">
    <span class="frame">${artwork(c)}<span class="kind">${icon(c.kind === "image" ? "image" : c.kind === "video" ? "play" : "smartphone", true)}${KINDS[c.kind]}</span></span>
    <span class="row">${label(c.label)}${score(c.score)}</span><b title="${c.name}">${c.name}</b>
    <span class="facts num"><span>${money(c.spend)}</span><span>CTR ${percent(c.ctr)}</span></span></button>`,
    )
    .join("")}</div>`;
  const columns = [
    ["Creative", "", "minmax(220px, 480px)"],
    ["Loại", "wide"],
    ["Spend", "r wide"],
    ["CTR", "r wide"],
    ["CPI", "r mid"],
    ["Score", "r wide"],
    ["Campaign", "r mid"],
    ["Label"],
  ];
  const table = evenTable(
    "Creative",
    columns,
    shown.map((c) => ({
      open: true,
      attrs: `data-creative="${c.id}"`,
      cells: [
        `<span class="person"><span class="thumb">${artwork(c)}</span><span><b title="${c.name}">${c.name}</b><small>${APPS[c.app].name}</small></span></span>`,
        KINDS[c.kind],
        money(c.spend),
        percent(c.ctr),
        money2(c.cpi),
        score(c.score),
        c.campaigns,
        label(c.label),
      ],
    })),
  );
  return `<div class="body stack">${labelTools(rows, "Tìm Creative", view)}
    <p class="note">${icon("info", true)}CPI của Creative là số Ad Platform báo, vì Adjust chưa có số liệu cấp Creative.</p>
    ${shown.length ? (state.view === "grid" ? grid : table) : noRows}</div>`;
}

function creativeDrawer(c) {
  openDrawer({
    title: c.name,
    sub: `${APPS[c.app].name}, ${KINDS[c.kind]}`,
    content: `<div class="creative-detail">${artwork(c)}<dl class="facts-grid num">${[
      ["Label", label(c.label)],
      ["Score", score(c.score)],
      ["Spend", money(c.spend)],
      ["CTR", percent(c.ctr)],
      ["CPI", money2(c.cpi)],
      ["Campaign", c.campaigns],
    ]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join("")}</dl></div>
      <section><h3>Thuộc tính</h3><div class="pickers">${[
        "Hook: Fail-Hook",
        "Âm thanh: ASMR",
        "Độ dài: 15 giây",
        "Tỷ lệ: 4:5",
      ]
        .map((t) => `<span class="chip plain">${t}</span>`)
        .join("")}</div></section>
      <section><h3>Campaign dùng Creative này</h3>${CAMPAIGNS.filter((x) => x.app === c.app)
        .slice(0, c.campaigns)
        .map(
          (x) => `<div class="changes">
        <li>${`<b>${x.name}</b>`}${label(x.label)}</li></div>`,
        )
        .join("")}</section>`,
    footer: `<button class="btn" type="button" data-toast="Mở form sửa thuộc tính">${icon("pencil", true)}Sửa thuộc tính</button>
      <button class="btn primary" type="button" data-toast="Đã gửi yêu cầu Recommendation">${icon("sparkles", true)}Yêu cầu Recommendation</button>`,
  });
}

function liftBar(row) {
  const at = (v) => `${((v - 0) / 3.6) * 100}%`;
  const low = row.lift < 1 ? " low" : "";
  return `<div><div class="ci-head"><span>Lift</span><b class="num">${lift(row.lift)}</b></div>
    <div class="ci" role="img" aria-label="Lift ${lift(row.lift)}, khoảng tin cậy ${lift(row.low)} đến ${lift(row.high)}">
    <span class="axis"></span><span class="range${low}" style="left:${at(row.low)};width:${((row.high - row.low) / 3.6) * 100}%"></span>
    <span class="one" style="left:${at(1)}"></span><span class="dot${low}" style="left:${at(row.lift)}"></span>
    <small style="left:${at(1)}">1x</small></div></div>`;
}

function insightsPage() {
  const rows = INSIGHTS.filter(inScope);
  const waiting = rows.filter((r) => r.status === "proposed");
  const item = (r) => `<article class="insight"><div><h3>${r.attribute} = ${r.value} có Win Rate ${
    r.lift > 1 ? `gấp ${String(r.lift).replace(".", ",")} lần` : "thấp hơn"
  } nhóm còn lại.</h3><div class="scope">
    <span class="chip plain">${APPS[r.app].name}</span><span class="chip plain">${PLATFORMS[r.platform].name}</span><span class="chip plain">${r.os}</span></div></div>
    <div>${liftBar(r)}<span class="muted small num">Win Rate ${percent(r.rate)} (${r.withN} mẫu), còn lại ${percent(r.base)} (${r.withoutN} mẫu)</span></div>
    <div class="do">${
      r.status === "proposed"
        ? `<button class="btn" type="button" data-insight="${r.id}" data-to="retired" aria-label="Bỏ Insight ${r.value}">Bỏ</button>
      <button class="btn primary" type="button" data-insight="${r.id}" data-to="confirmed" aria-label="Duyệt Insight ${r.value}">${icon("check", true)}Duyệt</button>`
        : `<span class="chip good">${icon("check", true)}Đã duyệt</span>`
    }</div></article>`;
  const done = rows.filter((r) => r.status === "confirmed");
  const table = evenTable(
    "Hiệu quả theo Hook",
    [
      ["Hook", "", "minmax(180px, 320px)"],
      ["Creative", "r wide"],
      ["Spend", "r"],
      ["ROAS D7", "r"],
      ["CPI", "r wide"],
      ["IPM", "r wide"],
      ["CTR", "r wide"],
    ],
    ATTRIBUTES.map(([name, n, spend, roas, cpi, ipm, ctr]) => ({
      cells: [
        `<b>${name}</b>`,
        n,
        money(spend),
        percent(roas),
        money2(cpi),
        String(ipm).replace(".", ","),
        percent(ctr),
      ],
    })),
  );
  return `<div class="body"><section><div class="section-head"><h2>Chờ duyệt</h2><span class="chip">${waiting.length}</span></div>
    ${waiting.length ? `<div class="insights">${waiting.map(item).join("")}</div>` : `<div class="empty"><b>Đã duyệt hết</b>Insight mới sẽ hiện ở đây sau lần tính tiếp theo.</div>`}</section>
    ${done.length ? `<section><div class="section-head"><h2>Đang dùng</h2><span class="chip plain">${done.length}</span></div><div class="insights">${done.map(item).join("")}</div></section>` : ""}
    <section><div class="section-head"><h2>Hiệu quả theo thuộc tính</h2><span class="end">${select(
      "attr",
      "Thuộc tính",
      [
        ["hook", "Hook"],
        ["sound", "Âm thanh"],
        ["length", "Độ dài"],
      ],
      "hook",
    )}</span></div>${table}</section></div>`;
}

function healthPage() {
  const cells = (marks) =>
    Array.from({ length: 48 }, (_, n) => {
      const hit = marks.split(" ").find((m) => m.slice(1) === String(n));
      return `<i class="${hit ? (hit[0] === "h" ? "m" : hit[0] === "m" ? "m" : "r") : ""}"></i>`;
    }).join("");
  return `<div class="body"><section><div class="section-head"><h2>Cần xử lý</h2><span class="chip bad">8 mục</span></div>
    <div class="issues">${ISSUES.map(
      (x) => `<article class="issue ${x.tone}"><span class="n num">${x.count}</span><div><b>${x.kind}</b>
      <p>${x.what}. ${x.impact}.</p></div><button class="btn" type="button" data-toast="${x.action}">${x.action}</button></article>`,
    ).join("")}</div>
    <p class="healthy"><b>Đang ổn</b>${HEALTHY.map((x) => `<span>${icon("circle-check", true)}${x}</span>`).join("")}</p></section>
    <section><div class="section-head"><h2>Dữ liệu về trong 48 giờ</h2><span class="end legend"><span><i style="--c:#86b2f8"></i>Đủ</span>
      <span><i style="--c:#cfdffb"></i>Một phần</span><span><i class="hollow"></i>Thiếu</span></span></div>
      <div class="heat">${SOURCES.map(
        ([name, marks]) => `<span>${name}</span><span class="cells" role="img"
        aria-label="${name}: ${marks ? "có giờ thiếu dữ liệu" : "đủ dữ liệu"}">${cells(marks)}</span>`,
      ).join("")}
        <span></span><span class="hours num"><span>27/12 12:00</span><span>28/12 00:00</span><span>28/12 12:00</span><span>29/12 00:00</span><span>29/12 12:00</span></span></div></section>
    <section><div class="section-head"><h2>Cảnh báo gần đây</h2></div>${evenTable(
      "Cảnh báo",
      [
        ["Loại"],
        ["Đối tượng", "", "minmax(180px, 420px)"],
        ["Thời điểm", "wide"],
        ["Chi tiết", "wide"],
        ["Trạng thái"],
      ],
      [
        [
          "Credential lỗi",
          "Google MCC Lutech",
          "Hôm nay 09:14",
          "Key bị từ chối",
          `<span class="chip bad">Chờ xử lý</span>`,
        ],
        [
          "Anomaly Hold",
          "Sort Master 3D, Meta",
          "Hôm nay 07:02",
          "Spend cao gấp 6 lần",
          `<span class="chip warn">Đang giữ</span>`,
        ],
        ["Gap", "Adjust, 1 giờ", "Hôm qua 11:00", "Tự chạy bù xong", `<span class="chip good">Đã xong</span>`],
      ].map((cells2) => ({ cells: cells2 })),
    )}</section></div>`;
}
