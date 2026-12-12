"use strict";

const rng = (() => {
  let s = 20261213;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
})();
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const between = (a, b) => a + rng() * (b - a);

const PLATFORMS = {
  meta: { name: "Meta", color: "#2F5EC4" },
  google: { name: "Google Ads", color: "#0E9384" },
  tiktok: { name: "TikTok", color: "#7A5AF8" },
};

const APPS = [
  { id: "com.lutech.blockjewel", short: "BJ", name: "Block Jewel Puzzle" },
  { id: "com.lutech.sortmaster", short: "SM", name: "Sort Master 3D" },
  { id: "com.lutech.fitplan", short: "FP", name: "FitPlan: Home Workout" },
];

const LABELS = ["winner", "candidate", "learning", "fatigued", "underperform"];
const HOOKS = ["Fail-Hook", "ASMR", "Satisfying", "UGC-Face", "Before-After", "Challenge", "Tutorial"];
const GEOS = ["US", "T1", "BR", "JP", "DE", "VN", "WW"];

function gatesFor(label, platformOnly) {
  if (label === "winner") return ["pass", "pass", "pass", "pass", "pass"];
  if (label === "fatigued") return ["pass", "pass", "pass", "pass", pick(["pass", "fail"])];
  if (label === "learning") {
    const g = ["pass", "fail", "fail", "pass", "na"];
    if (rng() > 0.5) g[0] = "fail";
    return g;
  }
  if (label === "candidate") {
    if (platformOnly) return ["pass", "pass", "pass", "pass", "pass"];
    return ["pass", "pass", "pass", pick(["fail", "pass"]), pick(["fail", "pass"])].map((x, i, a) =>
      i === 4 && a[3] === "pass" ? "fail" : x,
    );
  }
  return ["pass", "pass", "pass", pick(["pass", "fail"]), "fail"];
}

function scoreFor(label) {
  const r = { winner: [78, 94], candidate: [70, 84], learning: [35, 70], fatigued: [58, 76], underperform: [18, 55] };
  return Math.round(between(...r[label]));
}

const CAMPAIGNS = [];
for (let i = 0; i < 64; i += 1) {
  const app = pick(APPS);
  const platform = pick(["meta", "meta", "google", "tiktok", "tiktok"]);
  const os = rng() > 0.35 ? "android" : "ios";
  const label = pick(["winner", "candidate", "candidate", "learning", "learning", "learning", "fatigued", "underperform", "underperform"]);
  const spend = label === "learning" ? between(120, 2400) : between(2600, 48000);
  const cpi = between(0.45, 3.8) * (os === "ios" ? 1.8 : 1);
  const pendingInstalls = label === "learning" && rng() > 0.75;
  const roas = label === "winner" ? between(0.55, 0.95) : label === "underperform" ? between(0.12, 0.35) : between(0.3, 0.7);
  const trust = label === "learning" ? Math.round(between(62, 96)) : Math.round(between(82, 99));
  const geo = pick(GEOS);
  const hook = pick(HOOKS);
  CAMPAIGNS.push({
    id: `c${i + 1}`,
    name: `${app.short}_${os === "android" ? "AND" : "IOS"}_${geo}_${pick(["ROAS", "AEO", "MAI", "tCPI"])}_${hook}_${pick(["v1", "v2", "v3"])}_2026-${pick(["10", "11", "12"])}-${String(1 + Math.floor(rng() * 28)).padStart(2, "0")}${rng() > 0.7 ? "_broad-lookalike-1pct-payers" : ""}`,
    app,
    platform,
    os,
    label,
    spend,
    installs: pendingInstalls ? null : Math.round(spend / cpi),
    cpi: pendingInstalls ? null : cpi,
    roasD7: pendingInstalls ? null : roas,
    score: label === "learning" && rng() > 0.6 ? null : scoreFor(label),
    gates: gatesFor(label, false),
    trust,
    days: label === "learning" ? Math.ceil(between(1, 8)) : Math.ceil(between(9, 60)),
    ctr: between(0.6, 2.9),
  });
}

const CREATIVES = [];
const FORMATS = ["Video 9:16", "Video 1:1", "Video 16:9", "Image", "Playable"];
for (let i = 0; i < 28; i += 1) {
  const app = pick(APPS);
  const platformOnly = rng() > 0.6;
  let label = pick(LABELS);
  if (platformOnly && (label === "winner" || label === "fatigued")) label = "candidate";
  const hook = pick(HOOKS);
  const platforms = rng() > 0.5 ? ["meta", "tiktok"] : [pick(["meta", "google", "tiktok"])];
  CREATIVES.push({
    id: `cr${i + 1}`,
    name: `${app.short}_${hook}_${pick(["Girl", "Hand", "Gameplay", "Split", "Voice"])}_${pick(["15s", "22s", "30s", "6s"])}_${pick(["v1", "v2", "v4"])}`,
    app,
    platforms,
    label,
    platformOnly,
    format: pick(FORMATS),
    duration: pick(["0:06", "0:15", "0:22", "0:30"]),
    spend: between(150, 21000),
    ctr: between(0.5, 3.1),
    hookRate: between(18, 46),
    ipm: platformOnly ? null : between(2, 14),
    attrs: [hook, pick(["Hook <2s", "Hook 2–3s", "Hook >3s"]), pick(["Fast cut", "Medium", "Slow"])],
  });
}

const KPIS = [
  { key: "spend", label: "Spend", value: "$412,860", delta: "+8.4%", dir: "up", good: true, tip: "Platform spend, USD, UTC+7" },
  { key: "installs", label: "Installs", value: "286,104", delta: "+5.1%", dir: "up", good: true, tip: "Attributed Installs (Adjust)" },
  { key: "cpi", label: "CPI", value: "$1.44", delta: "+3.2%", dir: "up", good: false, tip: "Spend / Attributed Installs" },
  { key: "roas", label: "ROAS D7", value: "48.6%", delta: "−1.9 pt", dir: "down", good: false, tip: "Cohort revenue D7 / Spend" },
  { key: "winners", label: "Winners", value: "37", delta: "+4", dir: "up", good: true, tip: "Campaign + Creative label = winner" },
  { key: "trust", label: "Data Trust", value: "93", delta: "Coverage 97 · Freshness 88", dir: "", good: true, tip: "0.5 Coverage + 0.3 Freshness + 0.2 Revision" },
];

const DAYS = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(2026, 10, 13 + i);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
});
const SERIES = {
  spend: DAYS.map((_, i) => Math.round(11000 + i * 120 + between(-1800, 1800))),
  roas: DAYS.map((_, i) => (i > 24 ? null : +(42 + Math.sin(i / 4) * 5 + between(-2, 2)).toFixed(1))),
};

const LABEL_CHANGES = CAMPAIGNS.filter((c) => c.label !== "learning").slice(0, 7).map((c, i) => ({
  ...c,
  from: c.label === "winner" ? "candidate" : c.label === "fatigued" ? "winner" : c.label === "candidate" ? "learning" : "candidate",
  when: i < 3 ? "Hôm nay" : "Hôm qua",
}));

const LIFT = [
  { attr: "Hook length", value: "< 2s", withN: 84, wrWith: 0.31, wrWithout: 0.11, lift: 2.8, lo: 1.9, hi: 3.9 },
  { attr: "Pace", value: "Fast cut", withN: 112, wrWith: 0.24, wrWithout: 0.12, lift: 2.0, lo: 1.4, hi: 2.7 },
  { attr: "Hook type", value: "Fail-Hook", withN: 61, wrWith: 0.26, wrWithout: 0.15, lift: 1.7, lo: 1.1, hi: 2.6 },
  { attr: "Proof", value: "Gameplay real", withN: 93, wrWith: 0.2, wrWithout: 0.14, lift: 1.4, lo: 0.9, hi: 2.1 },
  { attr: "CTA", value: "End card", withN: 140, wrWith: 0.16, wrWithout: 0.17, lift: 0.94, lo: 0.6, hi: 1.4 },
  { attr: "Ratio", value: "16:9", withN: 38, wrWith: 0.08, wrWithout: 0.18, lift: 0.44, lo: 0.2, hi: 0.9 },
];

const INSIGHTS = [
  { id: "i1", status: "proposed", text: "Hook < 2s thắng gấp 2.8 lần (Android · Meta · D7)", ev: ["E1", "E2", "E4"], n: "84 vs 203 creatives", when: "Hôm nay" },
  { id: "i2", status: "proposed", text: "Fast cut + Fail-Hook: win rate 38% so với 13%", ev: ["E3", "E5"], n: "29 vs 251 creatives", when: "Hôm nay" },
  { id: "i3", status: "proposed", text: "Video 16:9 kém hơn rõ rệt trên TikTok", ev: ["E6"], n: "38 vs 249 creatives", when: "Hôm qua" },
  { id: "i4", status: "confirmed", text: "UGC-Face giữ ROAS D7 ổn định hơn 21% (iOS · Meta)", ev: ["E2", "E7"], n: "54 vs 160 creatives", when: "08/12" },
  { id: "i5", status: "confirmed", text: "Satisfying hook tăng Hook Rate TikTok +9 pt", ev: ["E1", "E8"], n: "71 vs 188 creatives", when: "02/12" },
  { id: "i6", status: "retired", text: "End card CTA tăng CT CVR", ev: ["E3"], n: "Lift về 0.94", when: "28/11" },
];

const ALERTS = [
  { kind: "anomaly", sev: "bad", ref: "Meta · act_2219…0431 · 12/12 14:00", detail: "Spend $8,940 vs avg $2,110 (+324%)", action: "Release" },
  { kind: "gap", sev: "warn", ref: "TikTok · 7340…9921 · 12/12 03:00–05:00", detail: "3 giờ · retry 2/5", action: "Retry" },
  { kind: "unmapped", sev: "warn", ref: "Google · 812-334-1190 · SM_web_test_brand", detail: "Spend $312 · không có app_id", action: "Gán App" },
  { kind: "orphan", sev: "warn", ref: "Adjust · campaign_id_network 120211…", detail: "1,204 installs · không khớp campaign", action: "Xem" },
  { kind: "untracked", sev: "warn", ref: "Meta · act_5521…8810 (LT Studio 04)", detail: "Spend 7 ngày $4,380", action: "Theo dõi" },
  { kind: "fx", sev: "warn", ref: "VND → USD · 13/12", detail: "Provisional 25,410 (Vietcombank chưa có)", action: "Override" },
];

const ACCOUNTS = ["Meta · LT Studio 01", "Meta · LT Studio 02", "Google · MCC Lutech", "TikTok · BC Lutech", "TikTok · BC Global"];
const HEAT = ACCOUNTS.map((_, ai) =>
  Array.from({ length: 48 }, (_, h) => {
    if (h >= 45) return "pend";
    if (ai === 3 && h >= 27 && h <= 29) return "gap";
    if (ai === 0 && h === 38) return "hold";
    return "ok";
  }),
);

const PERM_FEATURES = [
  ["overview", ["view"]],
  ["campaigns", ["view", "request_recommendation"]],
  ["creatives", ["view", "edit_attributes", "merge_split", "request_recommendation"]],
  ["insights", ["view", "review"]],
  ["data_health", ["view", "release_hold"]],
  ["connections", ["view", "manage"]],
  ["formulas", ["view", "manage"]],
  ["fx", ["view", "override"]],
  ["users", ["view", "manage"]],
  ["security", ["manage"]],
  ["audit", ["view"]],
  ["export_keys", ["manage"]],
];
const PERM_ACTIONS = ["view", "request_recommendation", "edit_attributes", "merge_split", "review", "release_hold", "manage", "override"];
const ROLE_DEFAULTS = {
  viewer: (f, a) => a === "view" && !["users", "audit", "connections"].includes(f),
  operator: (_f, a) =>
    a === "view" || ["request_recommendation", "edit_attributes", "merge_split", "review", "release_hold"].includes(a),
  admin: () => true,
};

window.PROTO = {
  PLATFORMS, APPS, LABELS, CAMPAIGNS, CREATIVES, KPIS, DAYS, SERIES, LABEL_CHANGES, LIFT, INSIGHTS, ALERTS, ACCOUNTS,
  HEAT, PERM_FEATURES, PERM_ACTIONS, ROLE_DEFAULTS,
};
