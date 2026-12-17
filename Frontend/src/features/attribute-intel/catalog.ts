export type ValueSpec = readonly [value: string, creatives: number, spend: number, roas: number];

// Short drama catalog values with a plausible share of Creatives and Spend, and ROAS relative to the scope. The
// mock endpoints scale these to the filters; nothing here is a measurement.
export const CATALOG: Readonly<Record<string, readonly ValueSpec[]>> = {
  format: [
    ["film", 14, 34, 1.22],
    ["live_action", 12, 24, 1.08],
    ["ugc", 8, 14, 0.82],
    ["slideshow", 6, 7, 0.64],
    ["motion", 4, 5, 0.9],
    ["unknown", 6, 8, 0.7],
  ],
  concept: [
    ["billionaire", 9, 22, 1.34],
    ["revenge", 9, 19, 1.18],
    ["romance", 10, 16, 0.95],
    ["werewolf", 5, 9, 1.12],
    ["rebirth", 4, 7, 1.05],
    ["family_drama", 5, 6, 0.74],
    ["mystery", 3, 4, 0.88],
    ["comedy", 3, 3, 0.6],
    ["unknown", 8, 14, 0.72],
  ],
  hook_type: [
    ["cliffhanger", 12, 28, 1.31],
    ["conflict", 10, 20, 1.14],
    ["plot_twist", 6, 12, 1.2],
    ["emotional", 7, 11, 0.86],
    ["question", 5, 7, 0.78],
    ["shock", 4, 6, 1.02],
    ["unknown", 8, 16, 0.76],
  ],
  hook_seconds: [
    ["0-1", 9, 21, 1.27],
    ["1-2", 14, 29, 1.15],
    ["2-3", 10, 17, 0.97],
    ["3-5", 6, 9, 0.8],
    ["5+", 3, 4, 0.58],
    ["unknown", 8, 20, 0.74],
  ],
  character: [
    ["female_lead", 14, 27, 1.1],
    ["ceo", 8, 18, 1.36],
    ["couple", 8, 14, 1.04],
    ["male_lead", 7, 12, 0.93],
    ["villain", 4, 7, 1.15],
    ["creature", 3, 5, 1.0],
    ["child", 2, 2, 0.6],
    ["unknown", 4, 15, 0.75],
  ],
  opening_visual: [
    ["dialogue", 13, 25, 1.18],
    ["close_up", 10, 20, 1.12],
    ["action_scene", 8, 16, 1.02],
    ["face", 6, 11, 0.9],
    ["text_card", 4, 5, 0.62],
    ["unknown", 9, 23, 0.8],
  ],
  pace_bucket: [
    ["fast", 20, 41, 1.17],
    ["medium", 16, 31, 0.97],
    ["slow", 6, 9, 0.66],
    ["unknown", 8, 19, 0.82],
  ],
  cta: [
    ["watch_now", 17, 37, 1.16],
    ["download", 10, 18, 0.96],
    ["install_now", 7, 12, 0.88],
    ["read_now", 4, 6, 1.0],
    ["unknown", 12, 27, 0.82],
  ],
  aspect_ratio: [
    ["9x16", 38, 82, 1.06],
    ["4x5", 7, 11, 0.8],
    ["1x1", 3, 4, 0.7],
    ["16x9", 2, 3, 0],
  ],
  audience: [
    ["women_35_plus", 12, 28, 1.25],
    ["women_18_34", 11, 21, 1.08],
    ["men_35_plus", 5, 8, 0.85],
    ["men_18_34", 4, 6, 0.72],
    ["unknown", 16, 37, 0.84],
  ],
  proof: [
    ["none", 22, 48, 1.04],
    ["rating", 6, 11, 1.0],
    ["downloads", 5, 8, 0.9],
    ["creator", 3, 5, 0.78],
    ["unknown", 12, 28, 0.94],
  ],
};

export const BASE_ROAS = 0.62;
export const BASE_CPM = 6.4;
export const BASE_CTR = 0.0112;
export const BASE_CPI = 2.35;
