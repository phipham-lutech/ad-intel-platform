# Golden fixtures

Hand-calculated input and expected data for the regression tests of `crates/data-core` (normalizers, writer, rollup,
metrics, evaluation, Cost Export). Terms follow [GLOSSARY.md](../../../GLOSSARY.md); formulas follow spec sections
7.1 to 7.6 and 7.5b. Every expected number below was worked out by hand and is written out in the case section. The test
`fixtures.test.mjs` recomputes the same numbers with exact integer arithmetic and fails when a fixture is inconsistent.

## Layout

```
<case-slug>/
  input/      source payloads and context (what the system receives)
  expected/   rows and outputs data-core must produce (what the system must store or emit)
```

A case with `step-1`, `step-2`, ... subfolders is a sequence. Steps run in order against the database state left by the
previous step, and `expected/step-N` is the state after step N. Input and expected always have the same step layout.

## Conventions

- **Natural keys only.** No uuid. Campaigns and ads use the platform external id, apps use `app_store_id` plus `os`.
- **Money is a decimal string.** Compare numerically: `"0"`, `"0.0000"` and `"1"`, `"1.000000"` are equal. Counts are
  JSON integers. No fractional JSON number appears anywhere.
- **`null` is Pending, `"0"` or `0` is Zero.** They are never interchangeable. A derived metric carries a `state`:
  `value`, `pending` (an input is Pending) or `undefined` (the denominator is zero). Pending and `undefined` both have
  `value: null`.
- **FX.** `fx_rate_applied` is units of Original Currency per 1 USD, so `spend_usd = spend_original / fx_rate_applied`.
  USD uses rate `1`. The rate is the one of the Reporting Date. When that date has no rate yet, the latest earlier rate
  is applied and `fx_provisional` is `true` (Provisional FX).
- **Rounding.** `spend_usd` and every derived `value` are rounded half up to 4 decimal places. `spend_original`
  keeps the precision of the source (Google `cost_micros` keeps 6 places). No fixture sits on an exact half, so half
  up and half even give the same result.
- **Ratios.** A derived row stores `numerator`, `denominator` and `multiplier`. The value is numerator times multiplier
  divided by denominator, rounded to 4 places. Percent metrics use multiplier `100`, all others `1`. Aggregates add
  numerators and denominators first and divide once.
- **Reporting time.** `reporting_date` and `reporting_hour` are Asia/Ho_Chi_Minh (UTC+7). Source rows keep the Ad
  Account local date and hour.
- **Synthetic data only.** Every numeric id starts with `9900000`, Store IDs are `com.example.*`, tokens are `demo_*`.
  There are no URLs, e-mail addresses or credentials. `fixtures.test.mjs` enforces this.
- **Shapes are provisional.** Platform payloads follow the public API documentation. SPK-001, SPK-002 and SPK-003 may
  change field names; then adjust the `input` files and keep the expected numbers. See the open questions at the end.

## Input files

| File                          | Content                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `context.json`                | Ad Account (platform, id, currency, timezone), campaign to app mapping, FX       |
| `meta_insights.json`          | Meta ad-level insights, hourly breakdown in the Ad Account timezone              |
| `google_search_response.json` | Google Ads `googleAds:search` rows with `segments.hour` and `metrics.costMicros` |
| `tiktok_report.json`          | TikTok ad-level hourly report                                                    |
| `adjust_report.json`          | Adjust cohort rows per install day and campaign: installs, clicks, revenue       |
| `adjust_skan_report.json`     | Adjust SKAN rows per postback day, campaign, conversion value                    |
| `adjust_creative_report.json` | Adjust creative-level report that returns no rows (no `creative_id_network`)     |
| `spend_by_install_date.json`  | Spend in USD per install date and campaign (ROAS and CPI denominator)            |
| `daily_series.json`           | Daily ROAS D7 and Spend of one campaign                                          |
| `evaluation_inputs.json`      | Peer Group size, per-subject percentiles and gate inputs                         |
| `formula_version.json`        | Weights and thresholds (spec 7.3 and 7.5 defaults)                               |
| `fx_updated_event.json`       | `fx.updated` event received from the `events` stream                             |
| `mapping_changed_event.json`  | `mapping.changed` event received from the `events` stream                        |

## Expected files

| File                         | Content                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `fact_delivery_hourly.json`  | Rows of `fact_delivery_hourly`, in the same order as the source rows            |
| `agg_app_hourly_spend.json`  | Rows of `agg_app_hourly_spend`; campaigns without an app are excluded           |
| `cost_export_daily.json`     | Daily Cost Export totals in USD, the sum of the rollup rows of the date         |
| `fact_cohort_daily.json`     | Rows of `fact_cohort_daily`; keys `d0,d1,d3,d7,d14,d30`, `null` when Pending    |
| `fact_skan_daily.json`       | Rows of `fact_skan_daily`, keyed by postback date, flagged `estimated`          |
| `derived_metrics.json`       | Derived metrics with numerator, denominator, multiplier, value and state        |
| `spend_revisions.json`       | New rows of `spend_revisions`, one per Reporting Date whose Spend changed       |
| `revision_stability.json`    | Revision Stability inputs and result for the 30 day window                      |
| `events.json`                | Events data-core emits on the `events` stream                                   |
| `cache_invalidations.json`   | Cost Export cache entries that must be deleted                                  |
| `data_health_alerts.json`    | Alerts that must exist after the step                                           |
| `velocity_acceleration.json` | Velocity and Acceleration per day                                               |
| `evaluations.json`           | Rows of `evaluations`: Component Scores, effective weights, Score, Gates, Label |
| `label_history.json`         | New rows of `label_history`                                                     |

## Case index

| Case                             | Covers                                              | Used by                     |
| -------------------------------- | --------------------------------------------------- | --------------------------- |
| `meta-vnd-delivery-2345`         | VND Spend at 23:45 stays on its Reporting Date      | CORE-002, CORE-005, EXP-001 |
| `google-cost-micros`             | `cost_micros` to 4 places, zero Spend row           | CORE-002                    |
| `adjust-null-vs-zero`            | Pending versus Zero for installs and revenue        | CORE-003, CORE-006          |
| `ios-skan-late-48h`              | SKAN postback 48 hours late stays out of the cohort | CORE-003                    |
| `view-through-exceeds-clicks`    | Installs above Link Clicks, CT CVR at most 100      | CORE-006                    |
| `spend-revision-t5`              | Spend revised on T-5, revision, idempotency         | CORE-004, EVA-002           |
| `peer-group-under-5`             | Peer Group below 5: no Score, Label learning        | EVA-002, EVA-003            |
| `fatigued-three-days`            | winner to fatigued after 3 falling days             | EVA-003, CORE-006           |
| `ad-account-timezone-offset`     | UTC-7 Ad Account hours map to UTC+7 hours           | CORE-001                    |
| `provisional-fx-then-official`   | Provisional FX replaced by the official rate        | CORE-001, CORE-005          |
| `campaign-without-app-id`        | Unmapped Campaign kept out of rollup                | CORE-002, CORE-005          |
| `creative-platform-only`         | Platform-only Evaluation, weights redistributed     | EVA-002, EVA-003            |
| `dst-spring-forward-los-angeles` | Missing local hour at DST start, no gap             | CORE-001                    |
| `dst-fall-back-los-angeles`      | Repeated local hour at DST end, no overlap          | CORE-001                    |

## Cases

### meta-vnd-delivery-2345

**Scenario.** A Meta Ad Account in VND, timezone Asia/Ho_Chi_Minh, has delivery at 23:45 on 2026-12-12. Meta reports it
inside the bucket `23:00:00 - 23:59:59` with `date_start` 2026-12-12. The Ad Account timezone equals the reporting
timezone, so the hour must stay Reporting Hour 23 of 2026-12-12 and must not roll into 2026-12-13. Each day has its own
FX Rate.

**Files.** Input: `meta_insights.json`, `context.json` (FX 25400 for 12-12, 25420 for 12-13). Expected:
`fact_delivery_hourly`, `agg_app_hourly_spend`, `cost_export_daily`.

**Hand calculation.**

- 612000 / 25400 = 24.094488... so `24.0945` (hour 21)
- 500000 / 25400 = 19.685039... so `19.6850` (hour 22)
- 1523000 / 25400 = 59.960629... so `59.9606` (hour 23, the 23:45 delivery)
- 750000 / 25420 = 29.504327... so `29.5043` (12-13 hour 0, uses the rate of 12-13, not 12-12)
- `agg_app_hourly_spend`: one row per hour with `spend_original_by_ccy` `{"VND": ...}`; impressions and link clicks
  are copied.
- `cost_export_daily`: 12-12 is 24.0945 + 19.6850 + 59.9606 = 103.7401; 12-13 is 29.5043. A normalizer that moves the
  23:45 delivery to 12-13 would produce 43.7795 and 89.4649 instead.

### google-cost-micros

**Scenario.** Google reports `metrics.costMicros` as an int64 string. Spend is `costMicros / 1,000,000`, kept exact in
`spend_original` (6 places), and `spend_usd` is that value to 4 places because the account is in USD (rate 1). Google
does not give Click-through or View-through installs, Hook Views or video plays, so those are `null`; `all_clicks`
equals `link_clicks` (spec 7.1).

**Files.** Input: `google_search_response.json`, `context.json`. Expected: `fact_delivery_hourly`.

**Hand calculation.**

- 12345678 / 1e6 = 12.345678 so `12.3457` (the 5th and 6th places `78` round up)
- 7000005 / 1e6 = 7.000005 so `7.0000` (`05` rounds down)
- 999999 / 1e6 = 0.999999 so `1.0000` (carries into the units)
- 0 / 1e6 = 0 so `0.0000`; the row is kept because a Zero Spend hour is data
- 123456 / 1e6 = 0.123456 so `0.1235`

### adjust-null-vs-zero

**Scenario.** Adjust data as of 2026-12-13 02:00 for three campaigns. Pending means Adjust has not delivered the value
(key absent or `null`), Zero means Adjust returned `0`. Cohort A (12-12) has no installs yet. Cohort B (12-11) has 150
installs; its D3 revenue is not reachable yet. Cohort C (12-10) has Adjust-confirmed 0 installs and 0 revenue.

**Files.** Input: `adjust_report.json`, `spend_by_install_date.json`, `context.json`. Expected: `fact_cohort_daily`,
`derived_metrics`.

**Hand calculation.**

- A: `installs` absent, so `attributed_installs` is `null`; all revenue keys `null`; clicks 40 and impressions 2000 are
  copied to `mmp_clicks` and `mmp_impressions`.
- B: installs 150; `ad_rev` d0 `12.50`, d1 `20.00`, d3 `null` (explicit null from Adjust), d7 to d30 `null` (absent);
  `iap_rev` and `sub_rev` d0 and d1 are `"0"` (Zero), the later keys `null`.
- C: installs `0`; `ad_rev`, `iap_rev`, `sub_rev` d0, d1, d3 are `"0"`, the later keys `null`.
- A CPI = 30.0000 / null, so state `pending`.
- B CPI = 75.0000 / 150 = 0.5000.
- B ROAS D1 All = (20.00 + 0 + 0) / 75.0000 = 0.266666... so `0.2667`.
- B ROAS D3 All: `ad_rev.d3` is `null`, so `pending` even though the other two sources are Zero.
- B LTV D1 All = 20.00 / 150 = 0.133333... so `0.1333`.
- C CPI = 10.0000 / 0, state `undefined` (zero denominator, not 0 and not Pending).
- C ROAS D3 All = (0 + 0 + 0) / 10.0000 = `0.0000`, state `value`: Zero revenue is a number.
- C LTV D3 All = 0 / 0, state `undefined`.

### ios-skan-late-48h

**Scenario.** An iOS campaign installs on 2026-12-10. At step 1 (2026-12-11) Adjust has the ATT cohort (9 installs) and
no SKAN postback. At step 2 (2026-12-12, 48 hours after the install day) the postbacks arrive and the cohort is
updated to 10 installs. SKAN is stored only in `fact_skan_daily`, keyed by the postback date, and never added to the
cohort (spec 7.5b).

**Files.** Input: `adjust_report.json`, `adjust_skan_report.json`, `context.json`. Expected: `fact_cohort_daily`,
`fact_skan_daily`.

**Hand calculation.**

- Step 1: cohort row installs 9, `ad_rev` d0 `1.20`, d1 `1.80`, `iap_rev` and `sub_rev` d0 and d1 `"0"`, rest `null`;
  `fact_skan_daily` is empty because no postback exists yet.
- Step 2: cohort installs 10 (the Adjust value, not 10 + 7). `fact_skan_daily` has one row for postback date 2026-12-12:
  installs 2 + 3 + 2 = 7, `conversion_values` `{"0": 2, "5": 3, "12": 2}`, `revenue_estimated` 0 + 4.50 + 3.00 =
  `7.50`, `estimated: true`. The row is not in `fact_cohort_daily` and `is_skan` stays `false`.

### view-through-exceeds-clicks

**Scenario.** Meta attributes 12 click-through and 35 view-through installs to an hour with only 20 Link Clicks. Total
installs (47) exceed Link Clicks, which is normal for view-through. CT CVR uses only click-through installs and must
stay at or below 100. Platform CPI divides by click-through plus view-through. Day totals add numerators and
denominators before dividing.

**Files.** Input: `meta_insights.json`, `context.json`. Expected: `fact_delivery_hourly`, `derived_metrics`.

**Hand calculation.**

- `fact_delivery_hourly`: hour 14 has `link_clicks` 20 (Meta `inline_link_clicks`), `all_clicks` 25 (`clicks`),
  `click_through_installs` 12 (`7d_click`), `view_through_installs` 35 (`1d_view`); hour 15 has 15, 18, 15, 40.
- Hour 14 CT CVR = 12 / 20 x 100 = `60.0000`; hour 14 Platform CPI = 47.0000 / (12 + 35) = 47 / 47 = `1.0000`.
- Hour 15 CT CVR = 15 / 15 x 100 = `100.0000` (the allowed upper bound); Platform CPI = 30.0000 / (15 + 40) = 30 / 55 =
  0.545454... so `0.5455`.
- Day CT CVR = (12 + 15) / (20 + 15) x 100 = 2700 / 35 = 77.142857... so `77.1429`. Averaging the two hourly ratios
  would give (60 + 100) / 2 = 80, which is wrong.
- Day Platform CPI = (47 + 30) / (47 + 55) = 77 / 102 = 0.754901... so `0.7549`.
- The wrong formula (all installs over Link Clicks) would give 47 / 20 x 100 = 235 for hour 14.

### spend-revision-t5

**Scenario.** On 2026-12-09 the pull for 2026-12-08 gives 60.00 and 40.00 (USD). On 2026-12-13 (day T-5, inside the
30-day Spend revision window) Meta revises the second hour to 52.50. A third pull returns the same payload again.

**Files.** Input: `meta_insights.json`, `context.json` for every step. Expected: `fact_delivery_hourly`,
`spend_revisions`, `events`, `cache_invalidations`, `revision_stability`.

**Hand calculation.**

- Step 1: first write, facts 60.0000 and 40.0000, no revision, no event, no cache deletion.
- Step 2: fact hour 11 becomes 52.5000. The day total changes from 60 + 40 = 100.0000 to 60 + 52.5 = 112.5000, so
  `spend_revisions` gets one row for 2026-12-08 with `old_spend_usd` 100.0000 and `new_spend_usd` 112.5000. `events`
  contains one `spend.revised`. `cache_invalidations` has the Cost Export entry of the app, os and date.
- Revision Stability (spec 7.4) = 100 x (1 - |12.5000| / 112.5000) = 100 - 11.1111 = `88.8889`; the file lists
  `adjustment_abs_usd` 12.5000 and `spend_window_usd` 112.5000.
- Step 3: identical payload, so facts are unchanged and there are no new revisions, events or cache deletions (the write
  is conditional, 0 rows updated).

### peer-group-under-5

**Scenario.** Five subjects, same App x OS x Ad Platform x Cohort Age. At step 1 the Peer Group has 4 members, so no
percentile is computed: Score is `null` and Label is at most learning even for subjects whose gates all pass. At step
2 the Peer Group has 5 members and Scores exist. Percentiles are given as input because the percentile method is not
fixed by the spec; the fixture tests the size rule and the weighted sum. Defaults: rev 0.35, acq 0.20, conv 0.15, ret
0.10, stab 0.10, trust 0.10; `good_score` 70.

**Files.** Input: `evaluation_inputs.json`, `formula_version.json`. Expected: `evaluations`.

**Hand calculation.**

- Step 1: peer size 4 for all subjects, Score `null`, Component Scores `null`, Label `learning`. Gates are still
  reported: subject 3 fails G1 (4 active days < 7) and subject 4 fails G4 (coverage 85 < 90).
- Step 2, subject 1: 0.35 x 80 + 0.20 x 60 + 0.15 x 70 + 0.10 x 50 + 0.10 x 90 + 0.10 x 100 = 28 + 12 + 10.5 + 5 + 9 +
  10 = `74.5`; all gates pass, Label `winner`.
- Subject 2: every percentile 100, Score `100`, all gates pass, `winner`.
- Subject 3: every percentile 60, Score `60`; G5 fails (Good Time Ratio 50 < 68), G1 to G3 pass, Score < 70, so
  `underperform`.
- Subject 4: 0.35 x 75 + 0.20 x 65 + 0.15 x 55 + 0.10 x 45 + 0.10 x 85 + 0.10 x 95 = 26.25 + 13 + 8.25 + 4.5 + 8.5 +
  9.5 = `70`; G3 fails (300 installs < 400), so `learning` although the Score is 70.
- Subject 5: every percentile 70, Score `70`; G4 fails (Data Trust 80 < 82), G1 to G3 pass and Score 70 >= 70, so
  `candidate`.

### fatigued-three-days

**Scenario.** One campaign was winner. Its ROAS D7 keeps rising but ever more slowly while daily Spend rises. Velocity
is M[t] - M[t-1] and Acceleration is Velocity[t] - Velocity[t-1] (spec 7.2). Spec 7.5 rule 1 turns a winner into
fatigued after 3 consecutive negative Accelerations while Spend does not decrease. The Score (76) and gates are given
and unchanged in every step.

**Files.** Input: `daily_series.json`, `evaluation_inputs.json`, `formula_version.json`. Expected:
`velocity_acceleration`, `evaluations`, `label_history`.

**Hand calculation.** ROAS D7 from 2026-12-05: 1.00, 1.10, 1.22, 1.32, 1.40, 1.44, 1.44. Spend rises 500, 520, ..., 620.

- Velocity: 12-06 0.10, 12-07 0.12, 12-08 0.10, 12-09 0.08, 12-10 0.04, 12-11 0.00.
- Acceleration: 12-07 0.12 - 0.10 = 0.02, 12-08 0.10 - 0.12 = -0.02, 12-09 0.08 - 0.10 = -0.02, 12-10 0.04 - 0.08 =
  -0.04, 12-11 0.00 - 0.04 = -0.04.
- Step 1 (as of 12-09): only 12-08 and 12-09 are negative, 2 days, so the winner stays `winner`; no history row.
- Step 2 (as of 12-10): 12-08, 12-09, 12-10 are negative, 3 days, Spend rising, so `fatigued`; `label_history` gets
  winner to fatigued on 2026-12-10 with the reason.
- Step 3 (as of 12-11): previous Label is fatigued; Acceleration is still negative for the last 3 days, so it does not
  return to winner; the Score 76 is not below 70, so it does not become underperform; it stays `fatigued`; no
  history row.

### ad-account-timezone-offset

**Scenario.** A Meta Ad Account in America/Phoenix (UTC-7 all year, no DST) reports local 2026-12-12. Reporting hours
are UTC+7, which is 14 hours ahead. The local day is therefore split across two Reporting Dates.

**Files.** Input: `meta_insights.json`, `context.json`. Expected: `fact_delivery_hourly`, `agg_app_hourly_spend`,
`cost_export_daily`.

**Hand calculation.** Reporting hour = local hour + 14, minus 24 and one day later when the sum reaches 24.

- local 00 gives 14 on 12-12; local 09 gives 23 on 12-12; local 10 gives 24, so 00 on 12-13; local 18 gives 32, so 08
  on 12-13; local 23 gives 37, so 13 on 12-13.
- Rate is 1 (USD), so `spend_usd` equals the Spend: 10.0000, 20.5000, 7.2500, 3.1000, 15.7500.
- `agg_app_hourly_spend` has one row per hour. `cost_export_daily`: 12-12 is 10.00 + 20.50 = `30.5000`; 12-13 is 7.25 +
  3.10 + 15.75 = `26.1000`.

### provisional-fx-then-official

**Scenario.** The FX job failed at 00:05 on 2026-12-13, so the pull of 2026-12-12 uses the rate of 2026-12-11 (25300)
and marks the rows `fx_provisional`. Later the official rate of 2026-12-12 (25400) arrives (`fx.updated`); the rows and
the rollup are recomputed and the Cost Export cache is cleared.

**Files.** Input: `meta_insights.json`, `context.json` (step 1); `fx_updated_event.json`, `context.json` (step 2).
Expected: `fact_delivery_hourly`, `agg_app_hourly_spend`, `cache_invalidations`.

**Hand calculation.**

- Step 1 at rate 25300, provisional: 1000000 / 25300 = 39.525691... so `39.5257`; 2000000 / 25300 = 79.051383... so
  `79.0514`.
- Step 2 at rate 25400, official: 1000000 / 25400 = 39.370078... so `39.3701`; 2000000 / 25400 = 78.740157... so
  `78.7402`. `fx_provisional` becomes `false`. `spend_original` is unchanged.
- `agg_app_hourly_spend` follows: hour 10 goes from 39.5257 to 39.3701 and hour 11 from 79.0514 to 78.7402.
- `cache_invalidations` has the Cost Export entry of the app, os and date 2026-12-12.

### campaign-without-app-id

**Scenario.** A TikTok campaign carries no `app_id`. Its Spend is stored with `app_id` null, a Data Health alert
`unmapped_campaign` exists, and none of it reaches the rollup or Cost Export. An admin then assigns the app; the rows
take the app, the rollup is rebuilt and the cache is cleared (spec 7.5b).

**Files.** Input: `tiktok_report.json`, `context.json` (step 1); `mapping_changed_event.json`, `context.json` (step
2). Expected: `fact_delivery_hourly`, `agg_app_hourly_spend`, `data_health_alerts`, `cache_invalidations`.

**Hand calculation.**

- Step 1: rate 1 (USD), so 25.60 gives `25.6000` and 18.40 gives `18.4000`; `app_store_id` and `os` are `null`.
  TikTok `video_watched_2s` is `hook_views` (900, 500) and `video_play_actions` is `video_plays` (3000, 1800); `clicks`
  is both `link_clicks` and `all_clicks` (120, 70); Click-through and View-through installs are `null`.
  `agg_app_hourly_spend` is empty. `data_health_alerts` has one `unmapped_campaign` alert for `tiktok:<campaign id>`.
- Step 2: the same fact rows with the app set to `com.example.puzzle` and `os` `ios`; the rollup has two rows
  (25.6000 and 18.4000, impressions 4000 and 2500, link clicks 120 and 70); `cache_invalidations` has the Cost Export
  entry for the app, os and date.

### creative-platform-only

**Scenario.** Three creatives of a Meta Android app. Adjust returns no `creative_id_network`, so each Evaluation is
platform-only (spec 7.5): G3 uses click-through installs, `S_acq` is the Platform CPI percentile, `S_conv` is the mean
of the Link CTR, Hook Rate (when the platform has it) and CT CVR percentiles, `S_rev` and `S_ret` are dropped and
their weight is shared equally by the remaining components, and the Label is at most candidate.

**Files.** Input: `evaluation_inputs.json`, `formula_version.json`, `adjust_creative_report.json`. Expected:
`evaluations`.

**Hand calculation.**

- Dropped weight 0.35 + 0.10 = 0.45; remaining components acq, conv, stab, trust: 0.45 / 4 = 0.1125 each. Effective
  weights: acq 0.20 + 0.1125 = 0.3125, conv 0.15 + 0.1125 = 0.2625, stab 0.10 + 0.1125 = 0.2125, trust 0.2125. They sum
  to 1.
- Creative X: conv = (80 + 70 + 60) / 3 = 70, acq 90, stab 50, trust 80. Score = 0.3125 x 90 + 0.2625 x 70 + 0.2125 x
  50 + 0.2125 x 80 = 28.125 + 18.375 + 10.625 + 17 = `74.125`. All gates pass (450 click-through installs >= 400) so
  the rules would give winner, the platform-only cap makes it `candidate`.
- Creative Y: no Hook Rate, conv = (40 + 50) / 2 = 45, acq 30, stab 60, trust 70. Score = 9.375 + 11.8125 + 12.75 +
  14.875 = `48.8125`. G5 fails, G1 to G3 pass, Score < 70, so `underperform`.
- Creative Z: conv = (90 + 80 + 70) / 3 = 80, acq 70, stab 70, trust 90. Score = 21.875 + 21 + 14.875 + 19.125 =
  `76.875`. G3 fails (380 < 400), so `learning` despite the Score.
- Every row has `platform_only` true, `rev` and `ret` `null`.

### dst-spring-forward-los-angeles

**Scenario.** A Meta Ad Account in America/Los_Angeles on the day DST starts (2026-03-08, local 02:00 jumps to 03:00).
The source has no local hour 02. Every source hour must map to exactly one UTC+7 hour with no gap and no duplicate.

**Files.** Input: `meta_insights.json`, `context.json`. Expected: `fact_delivery_hourly`.

**Hand calculation.** UTC+7 = UTC + 7 hours. PST is UTC-8, PDT is UTC-7.

| Source (local)     | Offset   | UTC instant      | Reporting date, hour |
| ------------------ | -------- | ---------------- | -------------------- |
| 2026-03-07 hour 23 | -8 (PST) | 2026-03-08 07:00 | 2026-03-08, 14       |
| 2026-03-08 hour 00 | -8 (PST) | 2026-03-08 08:00 | 2026-03-08, 15       |
| 2026-03-08 hour 01 | -8 (PST) | 2026-03-08 09:00 | 2026-03-08, 16       |
| 2026-03-08 hour 03 | -7 (PDT) | 2026-03-08 10:00 | 2026-03-08, 17       |
| 2026-03-08 hour 04 | -7 (PDT) | 2026-03-08 11:00 | 2026-03-08, 18       |

The five reporting hours 14 to 18 are consecutive. Rate is 1, so `spend_usd` is 5.0000, 6.0000, 7.0000, 8.0000, 9.0000.

### dst-fall-back-los-angeles

**Scenario.** The same account on the day DST ends (2026-11-01, local 02:00 returns to 01:00). Local hour 01 occurs
twice, so the source has two rows labelled `01:00:00 - 01:59:59` for the same ad and date. The first is the PDT hour
and the second is the PST hour; both must be kept and must land on different Reporting Hours.

**Files.** Input: `meta_insights.json`, `context.json`. Expected: `fact_delivery_hourly`.

**Hand calculation.**

| Source (local)           | Offset   | UTC instant      | Reporting date, hour |
| ------------------------ | -------- | ---------------- | -------------------- |
| 2026-10-31 hour 23       | -7 (PDT) | 2026-11-01 06:00 | 2026-11-01, 13       |
| 2026-11-01 hour 00       | -7 (PDT) | 2026-11-01 07:00 | 2026-11-01, 14       |
| 2026-11-01 hour 01 (1st) | -7 (PDT) | 2026-11-01 08:00 | 2026-11-01, 15       |
| 2026-11-01 hour 01 (2nd) | -8 (PST) | 2026-11-01 09:00 | 2026-11-01, 16       |
| 2026-11-01 hour 02       | -8 (PST) | 2026-11-01 10:00 | 2026-11-01, 17       |

The five reporting hours 13 to 17 are consecutive. The first hour-01 row has Spend 7.00 and goes to hour 15, the second
has 8.00 and goes to hour 16. Five source rows give five fact rows with distinct primary keys.

## Open questions for the spikes

1. **Repeated hour (DST end).** The fixture assumes Meta returns two rows with the same hour label, in chronological
   order. If Meta merges them into one row, or orders them differently, SPK-003 must say so and the case changes.
2. **Meta installs.** The split uses `action_attribution_windows` `7d_click` and `1d_view` on `mobile_app_install`.
   Every Meta row here carries the action explicitly. Whether a missing action means 0 is not pinned.
3. **Google and TikTok install split** is `null` here (spec 18.4); SPK-001 and SPK-003 decide.
4. **Adjust names.** `installs`, `clicks`, `impressions`, `<kind>_revenue_dN`, `skad_installs`, `skad_revenue` and
   `conversion_value` are assumed. Pending is an absent or `null` key. Retention stays `null` until SPK-002 shows
   whether Adjust returns it.
5. **SKAN flag.** Spec 7.5b requires an `estimated` flag; the column list in 9.1 does not show it, CTR-002 decides.
6. **App assignment.** The fixture assumes that assigning an app rewrites `app_id` and `os` of existing fact rows, so
   the rollup can be rebuilt from facts.
7. **Percentile method** is now fixed by spec 7.3 (percent rank with ties averaged, every component ranked). The
   evaluation inputs still carry ready-made percentiles; the method is covered by the data-core golden tests.

## Running the checks

From `Backend/`:

```bash
node --test contracts/fixtures/
```

`pnpm test` runs the same command. The test checks the file layout, the README hand calculations, the synthetic-data
rules, and recomputes hour mapping, FX, rounding, rollups, derived metrics, Velocity, Acceleration, Revision Stability,
Pending versus Zero mapping, SKAN grouping, Score, Gates and Label for every case.
