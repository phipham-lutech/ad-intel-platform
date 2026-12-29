"use strict";

// Every number, name and email in this file is made up.
const rng = (() => {
  let s = 20261229;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
})();
const between = (a, b) => a + rng() * (b - a);

const PLATFORMS = {
  meta: { name: "Meta", color: "#2563eb" },
  google: { name: "Google Ads", color: "#0e9384" },
  tiktok: { name: "TikTok", color: "#c026d3" },
};

const APPS = {
  bj: { name: "Block Jewel Puzzle", pkg: "com.lutech.blockjewel", art: "gems" },
  sm: { name: "Sort Master 3D", pkg: "com.lutech.sortmaster", art: "tubes" },
  fp: { name: "FitPlan: Home Workout", pkg: "com.lutech.fitplan", art: "rings" },
};

const LABELS = {
  winner: "Winner",
  candidate: "Candidate",
  learning: "Learning",
  fatigued: "Fatigued",
  underperform: "Underperform",
};
const GATES = ["Days", "Spend", "Installs", "Trust", "Stability"];

const DAILY = [
  ["16/12", 9.4, 58],
  ["17/12", 10.1, 61],
  ["18/12", 9.8, 64],
  ["19/12", 11.6, 63],
  ["20/12", 13.2, 69],
  ["21/12", 13.9, 74],
  ["22/12", 12.4, 78],
  ["23/12", 11.8, 81],
  ["24/12", 14.6, 86],
  ["25/12", 15.3, 84],
  ["26/12", 14.1, 91],
  ["27/12", 13.5, null],
  ["28/12", 12.9, null],
  ["29/12", 6.2, null],
].map(([date, spend, roas]) => ({ date, spend, roas }));

// name, app, platform, os, spend, cpi, roas (null = Pending), score (null = no Evaluation), opportunity, gates, label
const CAMPAIGNS = [
  ["BJ_AND_US_FailHook_V3", "bj", "meta", "Android", 24810, 1.12, 104, 91, 88, "ppppp", "winner"],
  ["SM_AND_T1_Satisfying_CBO", "sm", "tiktok", "Android", 21360, 0.94, 98, 87, 82, "ppppp", "winner"],
  ["BJ_IOS_US_ASMR_Broad", "bj", "meta", "iOS", 18740, 2.86, 92, 84, 71, "ppppf", "candidate"],
  ["FP_IOS_US_BeforeAfter_LAL", "fp", "meta", "iOS", 17205, 4.1, 89, 79, 74, "ppppf", "candidate"],
  ["SM_AND_BR_Challenge_UAC", "sm", "google", "Android", 15980, 0.38, 83, 76, 66, "pppfp", "candidate"],
  ["BJ_AND_JP_Tutorial_V1", "bj", "tiktok", "Android", 13450, 1.74, 71, 63, 40, "ppppf", "fatigued"],
  ["FP_AND_DE_UGCFace_AAA", "fp", "meta", "Android", 11920, 2.05, 68, 58, 35, "ppppf", "fatigued"],
  ["BJ_AND_WW_Gems_tCPA", "bj", "google", "Android", 9870, 0.52, 57, 49, 28, "pppff", "underperform"],
  ["SM_IOS_US_Satisfying_V2", "sm", "tiktok", "iOS", 7640, 2.42, null, 45, 61, "fppfn", "learning"],
  ["SM_AND_JP_ASMR_Pour", "sm", "google", "Android", 6120, 1.31, 39, 27, 12, "ppppf", "underperform"],
  ["FP_IOS_T1_Challenge_7Day", "fp", "tiktok", "iOS", 4310, 3.88, null, null, null, "fpffn", "learning"],
  ["BJ_AND_VN_FailHook_V4", "bj", "meta", "Android", 2980, 0.21, null, null, null, "ffpfn", "learning"],
].map(([name, app, platform, os, spend, cpi, roas, score, opp, gates, label], id) => ({
  id,
  name,
  app,
  platform,
  os,
  spend,
  cpi,
  roas,
  score,
  opp,
  gates,
  label,
}));

const CREATIVES = [
  ["Fail hook: xếp sai một ô", "bj", "video", 12480, 1.92, 1.02, 93, 4, "winner"],
  ["Đổ nước đúng màu, ASMR", "sm", "video", 11310, 2.14, 0.88, 90, 3, "winner"],
  ["Trước và sau 7 ngày", "fp", "video", 9870, 1.41, 3.74, 82, 3, "candidate"],
  ["Ba viên cùng màu, zoom cận", "bj", "video", 8420, 1.66, 1.24, 80, 2, "candidate"],
  ["Thử thách 30 giây", "sm", "playable", 7760, 2.87, 0.72, 78, 2, "candidate"],
  ["UGC: tập trong phòng khách", "fp", "video", 6940, 1.18, 4.02, 64, 2, "fatigued"],
  ["Cấp độ 99 không ai qua", "bj", "image", 6210, 0.94, 1.58, 61, 3, "fatigued"],
  ["Ống nghiệm cầu vồng", "sm", "image", 5380, 1.07, 1.11, 55, 1, "underperform"],
  ["Bốn động tác buổi sáng", "fp", "image", 4120, 0.88, 4.61, null, 1, "learning"],
  ["Ngọc rơi chậm, không lời", "bj", "video", 3650, 1.52, 1.3, null, 1, "learning"],
  ["Sắp xếp theo nhịp nhạc", "sm", "video", 3180, 1.73, 0.97, null, 1, "learning"],
  ["Đếm ngược 10 giây", "fp", "playable", 2240, 0.71, 5.08, 24, 1, "underperform"],
].map(([name, app, kind, spend, ctr, cpi, score, campaigns, label], id) => ({
  id,
  name,
  app,
  kind,
  spend,
  ctr,
  cpi,
  score,
  campaigns,
  label,
}));
const KINDS = { video: "Video", image: "Ảnh", playable: "Playable" };

const LABEL_CHANGES = [
  ["SM_AND_T1_Satisfying_CBO", "Campaign", "candidate", "winner", "Hôm nay"],
  ["Fail hook: xếp sai một ô", "Creative", "candidate", "winner", "Hôm nay"],
  ["BJ_AND_JP_Tutorial_V1", "Campaign", "winner", "fatigued", "Hôm qua"],
  ["FP_IOS_US_BeforeAfter_LAL", "Campaign", "learning", "candidate", "27/12"],
];

// low, value and high are the Lift and its confidence interval.
const INSIGHTS = [
  {
    id: 0,
    attribute: "Hook",
    value: "Fail-Hook",
    app: "bj",
    os: "Android",
    platform: "meta",
    lift: 2.4,
    low: 1.7,
    high: 3.3,
    withN: 38,
    withoutN: 112,
    rate: 42,
    base: 17.5,
    status: "proposed",
  },
  {
    id: 1,
    attribute: "Âm thanh",
    value: "ASMR",
    app: "sm",
    os: "Android",
    platform: "tiktok",
    lift: 1.9,
    low: 1.3,
    high: 2.8,
    withN: 27,
    withoutN: 84,
    rate: 37,
    base: 19.5,
    status: "proposed",
  },
  {
    id: 2,
    attribute: "Người xuất hiện",
    value: "UGC-Face",
    app: "fp",
    os: "iOS",
    platform: "meta",
    lift: 0.6,
    low: 0.4,
    high: 0.9,
    withN: 31,
    withoutN: 66,
    rate: 12.9,
    base: 21.5,
    status: "proposed",
  },
  {
    id: 3,
    attribute: "Độ dài",
    value: "Dưới 15 giây",
    app: "bj",
    os: "iOS",
    platform: "tiktok",
    lift: 1.6,
    low: 1.1,
    high: 2.3,
    withN: 44,
    withoutN: 71,
    rate: 29.5,
    base: 18.4,
    status: "confirmed",
  },
];
const ATTRIBUTES = [
  ["Fail-Hook", 38, 41200, 101, 1.08, 14.2, 2.1],
  ["Satisfying", 33, 36900, 95, 0.91, 13.6, 2.3],
  ["ASMR", 27, 28400, 93, 1.22, 11.9, 1.9],
  ["Before-After", 19, 21700, 87, 3.4, 6.8, 1.4],
  ["Challenge", 24, 19300, 76, 1.05, 9.7, 1.8],
  ["Tutorial", 21, 15800, 64, 1.61, 7.1, 1.2],
  ["UGC-Face", 31, 14200, 58, 2.94, 5.9, 1.1],
];

const ISSUES = [
  {
    tone: "bad",
    kind: "Credential lỗi",
    count: 1,
    what: "Google Ads: key bị từ chối từ 09:14 hôm nay",
    impact: "4 Ad Account ngừng cập nhật",
    action: "Mở Kết nối",
  },
  {
    tone: "warn",
    kind: "Anomaly Hold",
    count: 2,
    what: "Spend Meta của Sort Master 3D cao gấp 6 lần mức thường ngày",
    impact: "2 lô chờ kiểm tra trước khi tính",
    action: "Xem lô",
  },
  {
    tone: "warn",
    kind: "Unmapped Campaign",
    count: 5,
    what: "5 Campaign TikTok chưa gán App",
    impact: "$1.240 Spend chưa vào báo cáo",
    action: "Gán App",
  },
];
const HEALTHY = [
  "Gap",
  "Orphan Campaign",
  "Untracked Ad Account",
  "Enrichment",
  "FX provisional",
  "App Mapping Conflict",
];
const SOURCES = [
  ["Meta Ads", ""],
  ["Google Ads", "h39 h40 h41 h42 h43 h44 h45 h46 h47"],
  ["TikTok Ads", "r14 r15"],
  ["Adjust", "m22 r23"],
  ["Tỷ giá FX", ""],
];

const ROLES = {
  system: { name: "System Admin", reach: "Mọi user", desc: "Quản lý và xem tất cả", users: 2, total: 31 },
  branch: {
    name: "Branch Admin",
    reach: "Mọi user trừ System Admin",
    users: 1,
    total: 25,
    desc: "Như System Admin, trừ Sức khỏe dữ liệu, Audit, API keys và Bảo mật",
  },
  leader: {
    name: "Leader",
    reach: "Operator trong nhóm mình dẫn dắt",
    users: 3,
    total: 12,
    desc: "Làm việc như Operator và quản lý Operator trong nhóm",
  },
  operator: {
    name: "Operator",
    reach: "Không quản lý ai",
    users: 6,
    total: 9,
    desc: "Theo dõi Campaign, Creative và duyệt Insight",
  },
};

const USERS = [
  ["Nguyễn Linh", "linh@example.com", "system", null, ["bj", "sm", "fp"], "active", "Vừa xong"],
  ["Hồ Bảo", "bao@example.com", "system", null, ["bj", "sm", "fp"], "active", "2 giờ trước"],
  ["Vũ Mai", "mai@example.com", "branch", null, ["bj", "sm", "fp"], "active", "15 phút trước"],
  ["Đỗ Quân", "quan@example.com", "leader", "Puzzle", ["bj", "sm"], "active", "8 phút trước"],
  ["Lý Thảo", "thao@example.com", "leader", "Puzzle", ["bj"], "active", "1 giờ trước"],
  ["Phan Duy", "duy@example.com", "leader", "Fitness", ["fp"], "active", "Hôm qua"],
  ["Trần Minh", "minh@example.com", "operator", "Puzzle", ["bj", "sm"], "active", "3 phút trước"],
  ["Lê Hòa", "hoa@example.com", "operator", "Puzzle", ["bj"], "locked", "5 ngày trước"],
  ["Bùi Ngân", "ngan@example.com", "operator", "Puzzle", ["sm"], "active", "40 phút trước"],
  ["Tạ Khoa", "khoa@example.com", "operator", "Fitness", ["fp"], "active", "Hôm nay"],
  ["Đinh Vy", "vy@example.com", "operator", "Fitness", ["fp"], "active", "Hôm nay"],
  ["Phạm An", "an@example.com", "operator", null, ["bj"], "active", "Chưa đăng nhập"],
].map(([name, email, role, team, apps, status, seen], id) => ({ id, name, email, role, team, apps, status, seen }));
const TEAMS = ["Puzzle", "Fitness"];

// [key, area, Xem, Tạo, Sửa, Xóa, Quản lý, others]. A cell holds the lowest role that has it: s, b, l or o.
const PERMS = [
  ["overview", "Tổng quan", "o", "", "", "", "", []],
  ["campaigns", "Chiến dịch", "o", "", "", "", "", [["Yêu cầu đề xuất", "o"]]],
  [
    "creatives",
    "Creative",
    "o",
    "",
    "o",
    "",
    "",
    [
      ["Gộp và tách", "o"],
      ["Yêu cầu đề xuất", "o"],
    ],
  ],
  ["insights", "Insight", "o", "", "", "", "", [["Duyệt Insight", "o"]]],
  [
    "data_health",
    "Sức khỏe dữ liệu",
    "s",
    "",
    "",
    "",
    "",
    [
      ["Nhả lô bị giữ", "s"],
      ["Chạy bù dữ liệu", "s"],
    ],
  ],
  ["connections", "Kết nối", "b", "", "", "", "b", []],
  ["formulas", "Formula", "b", "", "", "", "b", []],
  ["fx", "Tỷ giá FX", "b", "", "", "", "", [["Ghi đè tỷ giá", "b"]]],
  ["users", "Users", "l", "b", "l", "b", "", []],
  ["roles", "Roles", "b", "b", "b", "b", "", []],
  ["teams", "Nhóm", "l", "", "", "", "b", []],
  ["security", "Bảo mật", "", "", "", "", "s", []],
  ["audit", "Audit", "s", "", "", "", "", []],
  ["export_keys", "API keys", "", "", "", "", "s", []],
];
const RANK = { operator: 0, leader: 1, branch: 2, system: 3 };
const NEED = { o: 0, l: 1, b: 2, s: 3 };
const roleHas = (role, need) => Boolean(need) && RANK[role] >= NEED[need];

const CONNECTIONS = [
  ["Meta Ads", "Meta system user VN", "12 Ad Account", "ok", "Vừa kiểm tra 12:04"],
  ["Google Ads", "Google MCC Lutech", "4 Ad Account", "bad", "Key bị từ chối từ 09:14"],
  ["TikTok Ads", "TikTok Business", "6 Ad Account", "ok", "Vừa kiểm tra 12:02"],
  ["Adjust", "Adjust report", "3 App", "ok", "Vừa kiểm tra 12:05"],
];
