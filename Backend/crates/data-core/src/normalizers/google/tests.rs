use contracts::ingest_raw_v1::IngestRawKind;
use rust_decimal::Decimal;
use serde_json::{Value, json};

use super::{GoogleDeliveryCountryNormalizer, GoogleDeliveryNormalizer, GoogleStructureNormalizer};
use crate::ingest::normalizer::NormalizeError;
use crate::ingest::rows::{Os, SourceCountryDeliveryRow, SourceDeliveryRow, SourceRow, SourceTime};
use crate::ingest::structure::{MediaKind, SourceStructure};
use crate::normalizers::testing::{deliveries, hour, run, structure};

fn result_row(overrides: Value) -> Value {
    let mut row = json!({
        "campaign": {"resourceName": "customers/9900000002/campaigns/9900000022001", "id": "9900000022001"},
        "adGroupAd": {"ad": {"id": "9900000023001"}},
        "segments": {"date": "2026-12-12", "hour": 10},
        "metrics": {"costMicros": "12345678", "impressions": "1500", "clicks": "60"}
    });
    for (key, value) in overrides.as_object().unwrap() {
        row[key] = value.clone();
    }
    row
}

fn delivery(rows: Vec<Value>, hourly_unavailable: bool) -> Result<Vec<SourceDeliveryRow>, NormalizeError> {
    let payload = json!({"results": rows, "fieldMask": "campaign.id,metrics.costMicros"});
    run(
        &GoogleDeliveryNormalizer,
        "google",
        IngestRawKind::Delivery,
        hourly_unavailable,
        &payload,
    )
    .map(deliveries)
}

fn one(overrides: Value) -> SourceDeliveryRow {
    delivery(vec![result_row(overrides)], false).unwrap().remove(0)
}

fn dec(text: &str) -> Decimal {
    text.parse().unwrap()
}

#[test]
fn a_search_row_maps_to_one_source_delivery_row() {
    assert_eq!(
        one(json!({})),
        SourceDeliveryRow {
            time: hour("2026-12-12", 10),
            ad_external_id: "9900000023001".to_owned(),
            campaign_external_id: "9900000022001".to_owned(),
            os: None,
            spend: dec("12.345678"),
            currency: Some("USD".to_owned()),
            impressions: 1500,
            link_clicks: 60,
            all_clicks: 60,
            click_through_installs: None,
            view_through_installs: None,
            hook_views: None,
            video_plays: None,
        }
    );
}

#[test]
fn cost_micros_become_spend_with_exactly_six_decimal_places() {
    for (micros, spend) in [
        ("12345678", "12.345678"),
        ("7000005", "7.000005"),
        ("999999", "0.999999"),
        ("123456", "0.123456"),
        ("1", "0.000001"),
        ("1000000", "1.000000"),
        ("9223372036854775807", "9223372036854.775807"),
    ] {
        let row = one(json!({"metrics": {"costMicros": micros, "impressions": "1", "clicks": "0"}}));
        assert_eq!(row.spend.to_string(), spend, "{micros} micros");
    }
}

#[test]
fn a_zero_cost_row_is_kept_with_zero_spend() {
    let row = one(json!({"metrics": {"costMicros": "0", "impressions": "5", "clicks": "0"}}));
    assert_eq!((row.spend, row.impressions, row.link_clicks), (Decimal::ZERO, 5, 0));
}

#[test]
fn cost_micros_may_come_as_a_plain_integer() {
    let row = one(json!({"metrics": {"costMicros": 7000005, "impressions": 800, "clicks": 20}}));
    assert_eq!(row.spend, dec("7.000005"));
}

#[test]
fn negative_cost_is_passed_on_for_the_validator_to_reject() {
    let row = one(json!({"metrics": {"costMicros": "-5000000", "impressions": "1", "clicks": "0"}}));
    assert!(row.spend.is_sign_negative());
}

#[test]
fn all_clicks_equal_link_clicks_and_install_split_and_video_metrics_are_null() {
    let row = one(json!({"metrics": {"costMicros": "1", "impressions": "100", "clicks": "3"}}));
    assert_eq!((row.link_clicks, row.all_clicks), (3, 3));
    assert_eq!(
        (
            row.click_through_installs,
            row.view_through_installs,
            row.hook_views,
            row.video_plays
        ),
        (None, None, None, None)
    );
}

#[test]
fn the_currency_of_the_row_wins_over_the_one_of_the_account() {
    let row = one(json!({"customer": {"currencyCode": "VND"}}));
    assert_eq!(row.currency.as_deref(), Some("VND"));
}

#[test]
fn a_payload_given_as_a_list_of_stream_batches_is_flattened_in_order() {
    let payload = json!([
        {"results": [result_row(json!({"segments": {"date": "2026-12-12", "hour": 10}}))]},
        {"results": [result_row(json!({"segments": {"date": "2026-12-12", "hour": 11}}))]}
    ]);
    let rows = deliveries(
        run(
            &GoogleDeliveryNormalizer,
            "google",
            IngestRawKind::Delivery,
            false,
            &payload,
        )
        .unwrap(),
    );
    let times: Vec<_> = rows.iter().map(|row| row.time).collect();
    assert_eq!(times, vec![hour("2026-12-12", 10), hour("2026-12-12", 11)]);
}

#[test]
fn a_row_without_segments_hour_is_a_daily_row() {
    let rows = delivery(vec![result_row(json!({"segments": {"date": "2026-12-12"}}))], true).unwrap();
    assert_eq!(
        rows[0].time,
        SourceTime::Day {
            date: "2026-12-12".parse().unwrap()
        }
    );
}

#[test]
fn required_fields_and_malformed_values_name_the_row_and_the_field() {
    for (overrides, needle) in [
        (
            json!({"metrics": {"impressions": "1", "clicks": "1"}}),
            "google delivery row 0 has no metrics.costMicros",
        ),
        (
            json!({"metrics": {"costMicros": "1", "clicks": "1"}}),
            "has no metrics.impressions",
        ),
        (
            json!({"metrics": {"costMicros": "1", "impressions": "1"}}),
            "has no metrics.clicks",
        ),
        (json!({"campaign": {}}), "has no campaign.id"),
        (json!({"adGroupAd": {}}), "has no adGroupAd.ad.id"),
        (json!({"segments": {"hour": 3}}), "has no segments.date"),
        (json!({"segments": {"date": "2026-12-12", "hour": -1}}), "has hour -1"),
        (
            json!({"metrics": {"costMicros": "1.5", "impressions": "1", "clicks": "1"}}),
            "expected a whole number",
        ),
    ] {
        let error = delivery(vec![result_row(overrides.clone())], false).unwrap_err();
        assert!(error.detail.contains(needle), "{overrides}: {error}");
    }
}

#[test]
fn an_empty_result_list_gives_no_rows_and_a_payload_without_results_is_an_error() {
    assert!(delivery(Vec::new(), false).unwrap().is_empty());
    let error = run(
        &GoogleDeliveryNormalizer,
        "google",
        IngestRawKind::Delivery,
        false,
        &json!({"error": {}}),
    )
    .unwrap_err();
    assert!(error.detail.contains("no search list"), "{error}");
}

#[test]
fn a_page_google_sends_without_results_is_an_empty_day_not_an_error() {
    for page in [
        json!({}),
        json!({"fieldMask": "campaign.id,metrics.costMicros"}),
        json!({"totalResultsCount": "0"}),
    ] {
        let rows = run(
            &GoogleDeliveryNormalizer,
            "google",
            IngestRawKind::Delivery,
            false,
            &page,
        )
        .unwrap();
        assert!(rows.is_empty(), "{page}");
    }
}

fn structure_of(payload: Value) -> Result<SourceStructure, NormalizeError> {
    run(
        &GoogleStructureNormalizer,
        "google",
        IngestRawKind::Structure,
        false,
        &payload,
    )
    .map(structure)
}

fn campaign_row(id: &str, setting: Value) -> Value {
    let mut campaign = json!({"id": id, "name": format!("App campaign {id}"), "status": "ENABLED"});
    if !setting.is_null() {
        campaign["appCampaignSetting"] = setting;
    }
    json!({"campaign": campaign})
}

fn ad_row(ad: &str, campaign: &str) -> Value {
    json!({"campaign": {"id": campaign}, "adGroupAd": {"status": "ENABLED", "ad": {"id": ad, "name": ""}}})
}

fn asset_row(ad: &str, asset: Value) -> Value {
    json!({"adGroupAd": {"ad": {"id": ad}}, "asset": asset})
}

fn video(id: &str, youtube: &str) -> Value {
    json!({"id": id, "type": "YOUTUBE_VIDEO", "youtubeVideoAsset": {"youtubeVideoId": youtube}})
}

fn image(id: &str, url: &str) -> Value {
    json!({"id": id, "type": "IMAGE", "imageAsset": {"fullSize": {"url": url}}})
}

#[test]
fn an_app_campaign_names_its_app_by_package_for_google_play() {
    let found = structure_of(json!({"campaigns": {"results": [
        campaign_row("9900000022001", json!({"appId": "com.example.puzzle", "appStore": "GOOGLE_APP_STORE"}))
    ]}}))
    .unwrap();
    let campaign = &found.campaigns[0];
    assert_eq!(
        (campaign.status.as_str(), campaign.name.as_str()),
        ("ENABLED", "App campaign 9900000022001")
    );
    let app = campaign.app.as_ref().unwrap();
    assert_eq!(app.platform_app_id, "com.example.puzzle");
    assert_eq!(app.store_id.as_deref(), Some("com.example.puzzle"));
    assert_eq!(app.os, Some(Os::Android));
}

#[test]
fn an_app_store_campaign_gives_the_os_but_not_a_store_id() {
    let found = structure_of(json!({"campaigns": [
        campaign_row("9900000022002", json!({"appId": "9900000017", "appStore": "APPLE_APP_STORE"}))
    ]}))
    .unwrap();
    let app = found.campaigns[0].app.as_ref().unwrap();
    assert_eq!(
        (app.platform_app_id.as_str(), app.store_id.as_deref(), app.os),
        ("9900000017", None, Some(Os::Ios))
    );
}

#[test]
fn a_campaign_without_an_app_setting_has_no_app() {
    let found = structure_of(json!({"campaigns": [campaign_row("9900000022003", Value::Null)]})).unwrap();
    assert_eq!(found.campaigns[0].app, None);
}

#[test]
fn an_ad_without_a_name_takes_its_id_as_the_display_name() {
    let found = structure_of(json!({
        "campaigns": [campaign_row("9900000022001", Value::Null)],
        "ads": [ad_row("9900000023001", "9900000022001")]
    }))
    .unwrap();
    assert_eq!(found.ads[0].name, "9900000023001");
    assert_eq!(found.ads[0].status, "ENABLED");
}

#[test]
fn an_ad_takes_a_video_before_an_image_before_a_playable_and_text_assets_are_skipped() {
    let found = structure_of(json!({
        "campaigns": [campaign_row("9900000022001", Value::Null)],
        "ads": [
            ad_row("9900000023001", "9900000022001"),
            ad_row("9900000023002", "9900000022001"),
            ad_row("9900000023003", "9900000022001"),
            ad_row("9900000023004", "9900000022001")
        ],
        "assets": [
            asset_row("9900000023001", json!({"id": "9900000031001", "type": "TEXT"})),
            asset_row("9900000023001", image("9900000032001", "https://cdn.example.test/a.jpg")),
            asset_row("9900000023001", video("9900000033001", "yt00000001")),
            asset_row("9900000023001", video("9900000033002", "yt00000002")),
            asset_row("9900000023002", image("9900000032002", "https://cdn.example.test/b.jpg")),
            asset_row("9900000023002", json!({"id": "9900000034001", "type": "MEDIA_BUNDLE"})),
            asset_row("9900000023003", json!({"id": "9900000034002", "type": "MEDIA_BUNDLE"})),
            asset_row("9900000023004", json!({"id": "9900000031002", "type": "TEXT"}))
        ]
    }))
    .unwrap();
    let refs: Vec<_> = found.ads.iter().map(|ad| ad.media_ref.as_deref()).collect();
    assert_eq!(
        refs,
        vec![
            Some("9900000033001"),
            Some("9900000032002"),
            Some("9900000034002"),
            None
        ]
    );
    let media: Vec<_> = found
        .media
        .iter()
        .map(|media| (media.external_ref.as_str(), media.kind))
        .collect();
    assert_eq!(
        media,
        vec![
            ("9900000033001", MediaKind::Video),
            ("9900000032002", MediaKind::Image),
            ("9900000034002", MediaKind::Playable)
        ]
    );
    assert_eq!(
        found.media[0].thumbnail_url.as_deref(),
        Some("https://img.youtube.com/vi/yt00000001/hqdefault.jpg")
    );
    assert_eq!(
        found.media[1].thumbnail_url.as_deref(),
        Some("https://cdn.example.test/b.jpg")
    );
    assert_eq!(found.media[2].thumbnail_url, None);
}

#[test]
fn an_asset_of_an_ad_the_payload_does_not_list_is_ignored() {
    let found = structure_of(json!({
        "campaigns": [campaign_row("9900000022001", Value::Null)],
        "assets": [asset_row("9900000023009", video("9900000033009", "yt00000009"))]
    }))
    .unwrap();
    assert!(found.ads.is_empty() && found.media.is_empty());
}

#[test]
fn an_empty_structure_gives_no_row_and_missing_ids_are_errors() {
    let rows = run(
        &GoogleStructureNormalizer,
        "google",
        IngestRawKind::Structure,
        false,
        &json!({"campaigns": []}),
    )
    .unwrap();
    assert!(rows.is_empty());
    let error = structure_of(json!({"campaigns": [{"campaign": {"name": "no id"}}]})).unwrap_err();
    assert_eq!(error.detail, "google campaign 0 has no campaign.id");
    let error = structure_of(json!({"ads": [{"campaign": {"id": "1"}, "adGroupAd": {}}]})).unwrap_err();
    assert_eq!(error.detail, "google ad 0 has no adGroupAd.ad.id");
    let error = structure_of(json!({"assets": [asset_row("1", json!({"type": "IMAGE"}))]})).unwrap_err();
    assert_eq!(error.detail, "google ad asset 0 has no asset.id");
}

fn by_country(rows: Vec<Value>, countries: Value) -> Result<Vec<SourceCountryDeliveryRow>, NormalizeError> {
    let payload = json!({"results": rows, "countries": countries});
    let rows = run(
        &GoogleDeliveryCountryNormalizer,
        "google",
        IngestRawKind::DeliveryCountry,
        false,
        &payload,
    )?;
    Ok(rows
        .into_iter()
        .map(|row| match row {
            SourceRow::CountryDelivery(row) => row,
            other => panic!("expected a country delivery row, got {other:?}"),
        })
        .collect())
}

fn country_row(campaign: &str, criterion: Option<&str>, targeting: bool, micros: &str) -> Value {
    let mut view = json!({"targetingLocation": targeting});
    if let Some(id) = criterion {
        view["countryCriterionId"] = json!(id);
    }
    json!({
        "campaign": {"id": campaign},
        "userLocationView": view,
        "segments": {"date": "2026-12-12"},
        "metrics": {"costMicros": micros, "impressions": "10", "clicks": "2"}
    })
}

#[test]
fn a_country_row_goes_to_the_unallocated_ad_of_its_campaign() {
    let rows = by_country(
        vec![country_row("7", Some("2410"), true, "250062813")],
        json!({"2410": "KR"}),
    )
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].country_code, "KR");
    let delivery = &rows[0].delivery;
    assert_eq!(delivery.ad_external_id, "unallocated:7");
    assert_eq!(delivery.campaign_external_id, "7");
    assert_eq!(
        delivery.time,
        SourceTime::Day {
            date: "2026-12-12".parse().unwrap()
        }
    );
    assert_eq!(delivery.spend, dec("250.062813"));
    assert_eq!(delivery.currency.as_deref(), Some("USD"));
    assert_eq!((delivery.impressions, delivery.link_clicks), (10, 2));
}

#[test]
fn targeted_and_untargeted_rows_of_one_country_add_up_per_campaign() {
    let rows = by_country(
        vec![
            country_row("7", Some("2410"), false, "1000000"),
            country_row("7", Some("2410"), true, "2500000"),
            country_row("8", Some("2410"), true, "4000000"),
        ],
        json!({"2410": "KR"}),
    )
    .unwrap();
    let totals: Vec<_> = rows
        .iter()
        .map(|row| {
            let delivery = &row.delivery;
            (
                delivery.campaign_external_id.as_str(),
                delivery.spend,
                delivery.impressions,
                delivery.all_clicks,
            )
        })
        .collect();
    assert_eq!(totals, [("7", dec("3.5"), 20, 4), ("8", dec("4"), 10, 2)]);
}

#[test]
fn a_country_google_does_not_name_is_the_unknown_country() {
    let rows = by_country(
        vec![
            country_row("7", Some("2999"), true, "1000000"),
            country_row("7", None, true, "2000000"),
        ],
        json!({}),
    )
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].country_code, "ZZ");
    assert_eq!(rows[0].delivery.spend, dec("3"));
}
