use contracts::ingest_raw_v1::IngestRawKind;
use rust_decimal::Decimal;
use serde_json::{Value, json};

use super::{MetaDeliveryCountryNormalizer, MetaDeliveryNormalizer, MetaStructureNormalizer};
use crate::ingest::normalizer::NormalizeError;
use crate::ingest::rows::{Os, SourceCountryDeliveryRow, SourceDeliveryRow, SourceRow, SourceTime};
use crate::ingest::structure::{MediaKind, SourceStructure};
use crate::normalizers::testing::{deliveries, hour, run, structure};

fn insights_row(overrides: Value) -> Value {
    let mut row = json!({
        "account_id": "9900000011001",
        "account_currency": "VND",
        "campaign_id": "9900000012001",
        "ad_id": "9900000013001",
        "date_start": "2026-12-12",
        "date_stop": "2026-12-12",
        "hourly_stats_aggregated_by_advertiser_time_zone": "23:00:00 - 23:59:59",
        "spend": "1523000",
        "impressions": "9000",
        "clicks": "190",
        "inline_link_clicks": "130",
        "actions": [{"action_type": "mobile_app_install", "value": "14", "7d_click": "11", "1d_view": "3"}],
        "video_3_sec_watched_actions": [{"action_type": "video_view", "value": "2800"}],
        "video_play_actions": [{"action_type": "video_view", "value": "8400"}]
    });
    for (key, value) in overrides.as_object().unwrap() {
        if value.is_null() {
            row.as_object_mut().unwrap().remove(key);
        } else {
            row[key] = value.clone();
        }
    }
    row
}

fn delivery(rows: Vec<Value>, hourly_unavailable: bool) -> Result<Vec<SourceDeliveryRow>, NormalizeError> {
    let payload = json!({"data": rows, "paging": {}});
    run(
        &MetaDeliveryNormalizer,
        "meta",
        IngestRawKind::Delivery,
        hourly_unavailable,
        &payload,
    )
    .map(deliveries)
}

fn one(overrides: Value) -> SourceDeliveryRow {
    delivery(vec![insights_row(overrides)], false).unwrap().remove(0)
}

fn dec(text: &str) -> Decimal {
    text.parse().unwrap()
}

#[test]
fn an_hourly_insights_row_maps_to_one_source_delivery_row() {
    let row = one(json!({}));
    assert_eq!(
        row,
        SourceDeliveryRow {
            time: hour("2026-12-12", 23),
            ad_external_id: "9900000013001".to_owned(),
            campaign_external_id: "9900000012001".to_owned(),
            os: None,
            spend: dec("1523000"),
            currency: Some("VND".to_owned()),
            impressions: 9000,
            link_clicks: 130,
            all_clicks: 190,
            click_through_installs: Some(11),
            view_through_installs: Some(3),
            hook_views: Some(2800),
            video_plays: Some(8400),
        }
    );
}

#[test]
fn rows_keep_payload_order_and_each_hour_label_keeps_the_ad_account_clock() {
    let rows = delivery(
        vec![
            insights_row(json!({"hourly_stats_aggregated_by_advertiser_time_zone": "21:00:00 - 21:59:59"})),
            insights_row(json!({
                "hourly_stats_aggregated_by_advertiser_time_zone": "00:00:00 - 00:59:59",
                "date_start": "2026-12-13"
            })),
        ],
        false,
    )
    .unwrap();
    assert_eq!(rows[0].time, hour("2026-12-12", 21));
    assert_eq!(rows[1].time, hour("2026-12-13", 0));
}

#[test]
fn spend_keeps_the_precision_the_platform_sent() {
    assert_eq!(one(json!({"spend": "24.50"})).spend.to_string(), "24.50");
    assert_eq!(one(json!({"spend": "0"})).spend, Decimal::ZERO);
}

#[test]
fn only_the_install_action_is_split_into_click_through_and_view_through() {
    let row = one(json!({"actions": [
        {"action_type": "link_click", "value": "99", "7d_click": "99"},
        {"action_type": "mobile_app_install", "value": "6", "7d_click": "5", "1d_view": "1"}
    ]}));
    assert_eq!(
        (row.click_through_installs, row.view_through_installs),
        (Some(5), Some(1))
    );
}

#[test]
fn view_through_can_exceed_link_clicks_and_is_never_mixed_into_click_through() {
    let row = one(json!({
        "inline_link_clicks": "20",
        "clicks": "25",
        "actions": [{"action_type": "mobile_app_install", "value": "47", "7d_click": "12", "1d_view": "35"}]
    }));
    assert_eq!((row.link_clicks, row.all_clicks), (20, 25));
    assert_eq!(
        (row.click_through_installs, row.view_through_installs),
        (Some(12), Some(35))
    );
}

#[test]
fn a_row_with_no_install_action_has_zero_installs() {
    for actions in [
        Value::Null,
        json!([]),
        json!([{"action_type": "link_click", "value": "3"}]),
    ] {
        let row = one(json!({ "actions": actions }));
        assert_eq!(
            (row.click_through_installs, row.view_through_installs),
            (Some(0), Some(0))
        );
    }
}

#[test]
fn an_attribution_window_the_install_action_leaves_out_has_no_events() {
    let row = one(json!({"actions": [{"action_type": "mobile_app_install", "value": "4", "7d_click": "4"}]}));
    assert_eq!(
        (row.click_through_installs, row.view_through_installs),
        (Some(4), Some(0))
    );
}

#[test]
fn an_install_action_without_any_window_leaves_the_split_unreported() {
    let row = one(json!({"actions": [{"action_type": "mobile_app_install", "value": "9"}]}));
    assert_eq!((row.click_through_installs, row.view_through_installs), (None, None));
}

#[test]
fn windows_other_than_7d_click_and_1d_view_are_not_installs_of_the_split() {
    let row = one(json!({"actions": [
        {"action_type": "mobile_app_install", "value": "9", "7d_click": "5", "1d_view": "1", "28d_click": "8"}
    ]}));
    assert_eq!(
        (row.click_through_installs, row.view_through_installs),
        (Some(5), Some(1))
    );
}

#[test]
fn an_ad_without_video_metrics_has_null_hook_views_and_video_plays() {
    let row = one(json!({"video_3_sec_watched_actions": null, "video_play_actions": null}));
    assert_eq!((row.hook_views, row.video_plays), (None, None));
}

#[test]
fn hook_views_are_the_video_view_action_now_that_graph_dropped_the_3_second_field() {
    let actions = json!([
        {"action_type": "mobile_app_install", "value": "14", "7d_click": "11", "1d_view": "3"},
        {"action_type": "video_view", "value": "2750", "7d_click": "2000", "1d_view": "750"}
    ]);
    let row = one(json!({"video_3_sec_watched_actions": null, "actions": actions}));
    assert_eq!(row.hook_views, Some(2750));
    assert_eq!(
        (row.click_through_installs, row.view_through_installs),
        (Some(11), Some(3))
    );
}

#[test]
fn the_3_second_field_of_an_older_payload_still_wins_over_the_video_view_action() {
    let actions = json!([{"action_type": "video_view", "value": "1"}]);
    assert_eq!(one(json!({"actions": actions})).hook_views, Some(2800));
}

#[test]
fn an_ad_whose_actions_hold_no_video_view_has_null_hook_views() {
    let row = one(json!({"video_3_sec_watched_actions": null}));
    assert_eq!(row.hook_views, None);
}

#[test]
fn an_absent_click_field_is_zero_clicks() {
    let row = one(json!({"inline_link_clicks": null, "clicks": null}));
    assert_eq!((row.link_clicks, row.all_clicks), (0, 0));
}

#[test]
fn a_row_without_an_hour_label_is_a_daily_row() {
    let rows = delivery(
        vec![insights_row(
            json!({"hourly_stats_aggregated_by_advertiser_time_zone": null}),
        )],
        true,
    )
    .unwrap();
    assert_eq!(
        rows[0].time,
        SourceTime::Day {
            date: "2026-12-12".parse().unwrap()
        }
    );
}

#[test]
fn a_row_without_its_currency_takes_the_one_of_the_ad_account() {
    assert_eq!(one(json!({"account_currency": null})).currency.as_deref(), Some("USD"));
}

#[test]
fn the_currency_of_the_row_wins_over_the_one_of_the_account() {
    assert_eq!(one(json!({})).currency.as_deref(), Some("VND"));
}

#[test]
fn an_hour_without_spend_whose_impressions_meta_left_out_has_zero_impressions() {
    // Meta drops zero metrics from a row it keeps for actions attributed to an hour without delivery.
    let row = one(json!({"spend": "0", "impressions": null, "inline_link_clicks": "0"}));
    assert_eq!(row.impressions, 0);
    assert_eq!(row.spend, dec("0"));
}

#[test]
fn installs_of_an_unknown_hour_are_left_out_and_the_other_rows_are_kept() {
    let hour = "hourly_stats_aggregated_by_advertiser_time_zone";
    let unplaced =
        json!({hour: "unknown", "spend": "0", "impressions": null, "inline_link_clicks": "0", "clicks": "0"});
    let rows = delivery(vec![insights_row(unplaced), insights_row(json!({}))], false).unwrap();
    assert_eq!(rows.len(), 1);
    for delivered in [
        json!({hour: "unknown"}),
        json!({hour: "unknown", "spend": "0", "impressions": "7"}),
    ] {
        let error = delivery(vec![insights_row(delivered)], false).unwrap_err();
        assert!(error.detail.contains("has hour label"), "{error}");
    }
}

#[test]
fn required_fields_and_malformed_values_name_the_row_and_the_field() {
    for (overrides, needle) in [
        (json!({"spend": null}), "meta delivery row 0 has no spend"),
        (json!({"impressions": null}), "has spend but no impressions"),
        (json!({"ad_id": null}), "has no ad_id"),
        (json!({"campaign_id": null}), "has no campaign_id"),
        (json!({"date_start": null}), "has no date_start"),
        (json!({"date_start": "12/12/2026"}), "expected YYYY-MM-DD"),
        (json!({"spend": "twelve"}), "expected a decimal number"),
        (json!({"impressions": "1.5"}), "expected a whole number"),
        (
            json!({"hourly_stats_aggregated_by_advertiser_time_zone": "noon"}),
            "has hour label",
        ),
        (json!({"actions": "none"}), "actions that are not a list"),
    ] {
        let error = delivery(vec![insights_row(overrides.clone())], false).unwrap_err();
        assert!(error.detail.contains(needle), "{overrides}: {error}");
    }
}

#[test]
fn the_row_index_in_an_error_counts_across_pages() {
    let payload = json!([
        {"data": [insights_row(json!({}))]},
        {"data": [insights_row(json!({"spend": null}))]}
    ]);
    let error = run(
        &MetaDeliveryNormalizer,
        "meta",
        IngestRawKind::Delivery,
        false,
        &payload,
    )
    .unwrap_err();
    assert!(error.detail.starts_with("meta delivery row 1 "), "{error}");
}

#[test]
fn an_empty_page_gives_no_rows_and_a_payload_without_data_is_an_error() {
    assert!(delivery(Vec::new(), false).unwrap().is_empty());
    let error = run(
        &MetaDeliveryNormalizer,
        "meta",
        IngestRawKind::Delivery,
        false,
        &json!({"error": {}}),
    )
    .unwrap_err();
    assert!(error.detail.contains("no insights list"), "{error}");
}

fn structure_of(payload: Value) -> Result<SourceStructure, NormalizeError> {
    run(
        &MetaStructureNormalizer,
        "meta",
        IngestRawKind::Structure,
        false,
        &payload,
    )
    .map(structure)
}

fn campaign(overrides: Value) -> Value {
    let mut base = json!({"id": "9900000012001", "name": "Puzzle Android Install", "effective_status": "ACTIVE"});
    for (key, value) in overrides.as_object().unwrap() {
        base[key] = value.clone();
    }
    base
}

fn ad(overrides: Value) -> Value {
    let mut base = json!({
        "id": "9900000013001",
        "name": "Hook 01",
        "effective_status": "PAUSED",
        "campaign_id": "9900000012001",
        "creative": {
            "id": "9900000014001",
            "video_id": "9900000015001",
            "thumbnail_url": "https://cdn.example.test/v1.jpg"
        }
    });
    for (key, value) in overrides.as_object().unwrap() {
        base[key] = value.clone();
    }
    base
}

#[test]
fn a_campaign_names_its_app_through_the_promoted_object_and_the_store_link() {
    let found = structure_of(json!({"campaigns": {"data": [campaign(json!({
        "promoted_object": {
            "application_id": "9900000016001",
            "object_store_url": "https://play.google.com/store/apps/details?id=com.example.puzzle&hl=en"
        }
    }))]}}))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!(app.platform_app_id, "9900000016001");
    assert_eq!(app.store_id.as_deref(), Some("com.example.puzzle"));
    assert_eq!(app.os, Some(Os::Android));
    assert_eq!(found.campaigns[0].status, "ACTIVE");
    assert_eq!(found.campaigns[0].name, "Puzzle Android Install");
}

#[test]
fn an_app_store_link_gives_the_os_and_the_app_store_number_as_store_id() {
    let found = structure_of(json!({"campaigns": [campaign(json!({
        "promoted_object": {
            "application_id": "9900000016002",
            "object_store_url": "https://apps.apple.com/us/app/example-puzzle/id9900000017"
        }
    }))]}))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!((app.store_id.as_deref(), app.os), (Some("9900000017"), Some(Os::Ios)));
}

#[test]
fn an_app_store_link_without_a_number_gives_the_os_only() {
    let found = structure_of(json!({"campaigns": [campaign(json!({
        "promoted_object": {
            "application_id": "9900000016003",
            "object_store_url": "https://apps.apple.com/us/app/example-puzzle/idfoo?mt=8"
        }
    }))]}))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!((app.store_id.as_deref(), app.os), (None, Some(Os::Ios)));
}

#[test]
fn a_campaign_without_a_promoted_app_stays_without_one() {
    for promoted in [json!({}), json!({"promoted_object": {"pixel_id": "1"}})] {
        let found = structure_of(json!({"campaigns": [campaign(promoted)]})).unwrap();
        assert_eq!(found.campaigns[0].app, None);
    }
}

fn ad_set(id: &str, campaign_id: &str, promoted: Value) -> Value {
    json!({"id": id, "campaign_id": campaign_id, "effective_status": "ACTIVE", "promoted_object": promoted})
}

#[test]
fn an_app_promotion_campaign_takes_its_app_from_its_ad_sets() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({"objective": "OUTCOME_APP_PROMOTION"}))],
        "adsets": [
            ad_set("9900000018001", "9900000012001", json!({"custom_event_type": "AD_IMPRESSION"})),
            ad_set("9900000018002", "9900000012001", json!({
                "application_id": "9900000016004",
                "object_store_url": "http://play.google.com/store/apps/details?id=com.example.drama",
                "custom_event_type": "AD_IMPRESSION"
            })),
            ad_set("9900000018003", "9900000012999", json!({"application_id": "9900000016999"}))
        ]
    }))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!(app.platform_app_id, "9900000016004");
    assert_eq!(
        (app.store_id.as_deref(), app.os),
        (Some("com.example.drama"), Some(Os::Android))
    );
}

#[test]
fn the_promoted_object_of_the_campaign_wins_over_the_one_of_its_ad_sets() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({"promoted_object": {"application_id": "9900000016001"}}))],
        "adsets": {"data": [ad_set("9900000018001", "9900000012001", json!({"application_id": "9900000016005"}))]}
    }))
    .unwrap();
    assert_eq!(
        found.campaigns[0].app.as_ref().unwrap().platform_app_id,
        "9900000016001"
    );
}

#[test]
fn an_unknown_store_link_keeps_the_platform_app_id_only() {
    let found = structure_of(json!({"campaigns": [campaign(json!({
        "promoted_object": {"application_id": "9900000016003", "object_store_url": "https://example.test/app"}
    }))]}))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!((app.store_id.as_deref(), app.os), (None, None));
}

#[test]
fn the_attribution_spec_becomes_the_window_notation_of_the_install_split() {
    let found = structure_of(json!({"campaigns": [campaign(json!({"attribution_spec": [
        {"event_type": "CLICK_THROUGH", "window_days": 7},
        {"event_type": "VIEW_THROUGH", "window_days": 1},
        {"event_type": "ENGAGED_VIDEO_VIEW", "window_days": 1}
    ]}))]}))
    .unwrap();
    assert_eq!(
        found.campaigns[0].attribution_window.as_deref(),
        Some("7d_click,1d_view")
    );
    assert_eq!(
        structure_of(json!({"campaigns": [campaign(json!({}))]}))
            .unwrap()
            .campaigns[0]
            .attribution_window,
        None
    );
}

#[test]
fn an_ad_keeps_its_shareable_preview_link() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({}))],
        "ads": {"data": [
            ad(json!({"preview_shareable_link": "https://fb.me/preview01"})),
            ad(json!({"id": "9900000013002", "preview_shareable_link": ""})),
            ad(json!({"id": "9900000013003"}))
        ]}
    }))
    .unwrap();
    let links: Vec<_> = found.ads.iter().map(|ad| ad.preview_url.as_deref()).collect();
    assert_eq!(links, vec![Some("https://fb.me/preview01"), None, None]);
}

#[test]
fn an_ad_takes_its_video_id_image_hash_or_playable_asset_as_platform_media() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({}))],
        "ads": {"data": [
            ad(json!({})),
            ad(json!({"id": "9900000013002", "creative": {
                "image_hash": "9900000018hash",
                "thumbnail_url": "https://cdn.example.test/i.jpg"
            }})),
            ad(json!({"id": "9900000013003", "creative": {"playable_asset_id": "9900000019"}})),
            ad(json!({"id": "9900000013004", "creative": {
                "object_story_spec": {"video_data": {"video_id": "9900000015002"}}
            }})),
            ad(json!({"id": "9900000013005", "creative": {"id": "9900000014005"}}))
        ]}
    }))
    .unwrap();
    let refs: Vec<_> = found.ads.iter().map(|ad| ad.media_ref.as_deref()).collect();
    assert_eq!(
        refs,
        vec![
            Some("9900000015001"),
            Some("9900000018hash"),
            Some("9900000019"),
            Some("9900000015002"),
            None
        ]
    );
    let kinds: Vec<_> = found.media.iter().map(|media| media.kind).collect();
    assert_eq!(
        kinds,
        vec![
            MediaKind::Video,
            MediaKind::Image,
            MediaKind::Playable,
            MediaKind::Video
        ]
    );
    assert_eq!(
        found.media[0].thumbnail_url.as_deref(),
        Some("https://cdn.example.test/v1.jpg")
    );
    assert_eq!(found.ads[0].status, "PAUSED");
    assert_eq!(found.ads[0].campaign_external_id, "9900000012001");
}

#[test]
fn two_ads_sharing_a_video_share_one_platform_media() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({}))],
        "ads": [ad(json!({})), ad(json!({"id": "9900000013002"}))]
    }))
    .unwrap();
    assert_eq!(found.ads.len(), 2);
    assert_eq!(found.media.len(), 1);
}

#[test]
fn a_campaign_listed_on_two_pages_is_kept_once() {
    let found = structure_of(json!({"campaigns": [
        {"data": [campaign(json!({}))]},
        {"data": [campaign(json!({"promoted_object": {"application_id": "9900000016001"}}))]}
    ]}))
    .unwrap();
    assert_eq!(found.campaigns.len(), 1);
    assert_eq!(
        found.campaigns[0].app.as_ref().unwrap().platform_app_id,
        "9900000016001"
    );
}

#[test]
fn the_ad_campaign_can_sit_in_a_nested_object() {
    let found = structure_of(json!({
        "campaigns": [campaign(json!({}))],
        "ads": [ad(json!({"campaign_id": null, "campaign": {"id": "9900000012001"}}))]
    }))
    .unwrap();
    assert_eq!(found.ads[0].campaign_external_id, "9900000012001");
}

#[test]
fn a_structure_payload_without_entities_gives_no_row_and_missing_ids_are_errors() {
    let rows = run(
        &MetaStructureNormalizer,
        "meta",
        IngestRawKind::Structure,
        false,
        &json!({}),
    )
    .unwrap();
    assert!(rows.is_empty());
    let error = structure_of(json!({"campaigns": [{"name": "no id"}]})).unwrap_err();
    assert_eq!(error.detail, "meta campaign 0 has no id");
    let error = structure_of(json!({"ads": [ad(json!({"campaign_id": null}))]})).unwrap_err();
    assert_eq!(error.detail, "meta ad 0 has no campaign_id");
}

fn by_country(rows: Vec<Value>) -> Vec<SourceCountryDeliveryRow> {
    let payload = json!({"data": rows, "paging": {}});
    run(
        &MetaDeliveryCountryNormalizer,
        "meta",
        IngestRawKind::DeliveryCountry,
        false,
        &payload,
    )
    .unwrap()
    .into_iter()
    .map(|row| match row {
        SourceRow::CountryDelivery(row) => row,
        other => panic!("expected a country delivery row, got {other:?}"),
    })
    .collect()
}

#[test]
fn a_country_row_reads_the_delivery_fields_on_its_day_and_its_country() {
    let daily = |country: Value| {
        insights_row(json!({"hourly_stats_aggregated_by_advertiser_time_zone": null, "country": country}))
    };
    let rows = by_country(vec![daily(json!("US")), daily(json!("unknown")), daily(Value::Null)]);
    let countries: Vec<&str> = rows.iter().map(|row| row.country_code.as_str()).collect();
    assert_eq!(countries, vec!["US", "ZZ", "ZZ"]);
    let first = &rows[0].delivery;
    assert_eq!(
        first.time,
        SourceTime::Day {
            date: "2026-12-12".parse().unwrap()
        }
    );
    assert_eq!(first.spend, dec("1523000"));
    assert_eq!(first.currency.as_deref(), Some("VND"));
    assert_eq!(
        (first.impressions, first.link_clicks, first.all_clicks),
        (9000, 130, 190)
    );
    assert_eq!(
        (first.click_through_installs, first.view_through_installs),
        (Some(11), Some(3))
    );
}
