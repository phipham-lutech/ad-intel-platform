use contracts::ingest_raw_v1::IngestRawKind;
use rust_decimal::Decimal;
use serde_json::{Value, json};

use super::{TiktokDeliveryCountryNormalizer, TiktokDeliveryNormalizer, TiktokStructureNormalizer};
use crate::ingest::normalizer::NormalizeError;
use crate::ingest::rows::{Os, SourceCountryDeliveryRow, SourceDeliveryRow, SourceRow, SourceTime};
use crate::ingest::structure::{MediaKind, SourceStructure};
use crate::normalizers::testing::{deliveries, hour, run, structure};

fn report_row(dimensions: Value, metrics: Value) -> Value {
    let mut row = json!({
        "dimensions": {"ad_id": "9900000113001", "stat_time_hour": "2026-12-12 09:00:00"},
        "metrics": {
            "campaign_id": "9900000112001",
            "spend": "25.60",
            "impressions": "4000",
            "clicks": "120",
            "video_play_actions": "3000",
            "video_watched_2s": "900",
            "currency": "USD"
        }
    });
    for (section, overrides) in [("dimensions", dimensions), ("metrics", metrics)] {
        for (key, value) in overrides.as_object().unwrap() {
            if value.is_null() {
                row[section].as_object_mut().unwrap().remove(key);
            } else {
                row[section][key] = value.clone();
            }
        }
    }
    row
}

fn delivery(rows: Vec<Value>, hourly_unavailable: bool) -> Result<Vec<SourceDeliveryRow>, NormalizeError> {
    let payload =
        json!({"code": 0, "message": "OK", "data": {"list": rows, "page_info": {"page": 1, "total_page": 1}}});
    run(
        &TiktokDeliveryNormalizer,
        "tiktok",
        IngestRawKind::Delivery,
        hourly_unavailable,
        &payload,
    )
    .map(deliveries)
}

fn one(dimensions: Value, metrics: Value) -> SourceDeliveryRow {
    delivery(vec![report_row(dimensions, metrics)], false)
        .unwrap()
        .remove(0)
}

#[test]
fn a_report_row_maps_to_one_source_delivery_row() {
    assert_eq!(
        one(json!({}), json!({})),
        SourceDeliveryRow {
            time: hour("2026-12-12", 9),
            ad_external_id: "9900000113001".to_owned(),
            campaign_external_id: "9900000112001".to_owned(),
            os: None,
            spend: "25.60".parse().unwrap(),
            currency: Some("USD".to_owned()),
            impressions: 4000,
            link_clicks: 120,
            all_clicks: 120,
            click_through_installs: None,
            view_through_installs: None,
            hook_views: Some(900),
            video_plays: Some(3000),
        }
    );
}

#[test]
fn spend_keeps_the_precision_the_platform_sent() {
    assert_eq!(one(json!({}), json!({"spend": "18.40"})).spend.to_string(), "18.40");
    assert_eq!(one(json!({}), json!({"spend": "0"})).spend, Decimal::ZERO);
}

#[test]
fn a_report_without_video_metrics_has_null_hook_views_and_video_plays() {
    let row = one(json!({}), json!({"video_watched_2s": null, "video_play_actions": null}));
    assert_eq!((row.hook_views, row.video_plays), (None, None));
}

#[test]
fn zero_video_metrics_are_zero_not_null() {
    let row = one(json!({}), json!({"video_watched_2s": "0", "video_play_actions": "0"}));
    assert_eq!((row.hook_views, row.video_plays), (Some(0), Some(0)));
}

#[test]
fn the_hour_is_the_one_the_bucket_starts_in() {
    for (bucket, date, hour_of_day) in [
        ("2026-12-12 00:00:00", "2026-12-12", 0),
        ("2026-12-12 23:00:00", "2026-12-12", 23),
        ("2026-03-08 03:00:00", "2026-03-08", 3),
    ] {
        let row = one(json!({"stat_time_hour": bucket}), json!({}));
        assert_eq!(row.time, hour(date, hour_of_day), "{bucket}");
    }
}

#[test]
fn a_daily_report_row_is_a_daily_row() {
    let row = delivery(
        vec![report_row(
            json!({"stat_time_hour": null, "stat_time_day": "2026-12-12 00:00:00"}),
            json!({}),
        )],
        true,
    )
    .unwrap()
    .remove(0);
    assert_eq!(
        row.time,
        SourceTime::Day {
            date: "2026-12-12".parse().unwrap()
        }
    );
}

#[test]
fn the_campaign_id_may_sit_in_the_dimensions() {
    let row = one(json!({"campaign_id": "9900000112002"}), json!({"campaign_id": null}));
    assert_eq!(row.campaign_external_id, "9900000112002");
}

#[test]
fn a_row_without_its_currency_takes_the_one_of_the_ad_account() {
    assert_eq!(
        one(json!({}), json!({"currency": null})).currency.as_deref(),
        Some("USD")
    );
}

#[test]
fn a_currency_tiktok_could_not_give_is_the_one_of_the_ad_account() {
    assert_eq!(
        one(json!({}), json!({"currency": "0"})).currency.as_deref(),
        Some("USD")
    );
}

#[test]
fn the_currency_of_the_row_wins_over_the_one_of_the_account() {
    assert_eq!(
        one(json!({}), json!({"currency": "VND"})).currency.as_deref(),
        Some("VND")
    );
}

#[test]
fn pages_given_as_a_list_are_flattened_in_order() {
    let payload = json!([
        {"list": [report_row(json!({"stat_time_hour": "2026-12-12 09:00:00"}), json!({}))]},
        {"data": {"list": [report_row(json!({"stat_time_hour": "2026-12-12 10:00:00"}), json!({}))]}}
    ]);
    let rows = deliveries(
        run(
            &TiktokDeliveryNormalizer,
            "tiktok",
            IngestRawKind::Delivery,
            false,
            &payload,
        )
        .unwrap(),
    );
    let times: Vec<_> = rows.iter().map(|row| row.time).collect();
    assert_eq!(times, vec![hour("2026-12-12", 9), hour("2026-12-12", 10)]);
}

#[test]
fn required_fields_and_malformed_values_name_the_row_and_the_field() {
    for (dimensions, metrics, needle) in [
        (
            json!({}),
            json!({"spend": null}),
            "tiktok delivery row 0 has no metrics.spend",
        ),
        (json!({}), json!({"impressions": null}), "has no metrics.impressions"),
        (json!({}), json!({"clicks": null}), "has no metrics.clicks"),
        (json!({}), json!({"campaign_id": null}), "has no metrics.campaign_id"),
        (json!({}), json!({"campaign_id": "0"}), "has no Campaign"),
        (json!({"ad_id": null}), json!({}), "has no dimensions.ad_id"),
        (
            json!({"stat_time_hour": null}),
            json!({}),
            "has no dimensions.stat_time_day",
        ),
        (
            json!({"stat_time_hour": "09:00"}),
            json!({}),
            "expected YYYY-MM-DD HH:MM:SS",
        ),
        (json!({}), json!({"spend": "12,5"}), "expected a decimal number"),
        (json!({}), json!({"clicks": "1.2"}), "expected a whole number"),
    ] {
        let error = delivery(vec![report_row(dimensions.clone(), metrics.clone())], false).unwrap_err();
        assert!(error.detail.contains(needle), "{dimensions} {metrics}: {error}");
    }
}

#[test]
fn an_empty_list_gives_no_rows_and_a_payload_without_a_list_is_an_error() {
    assert!(delivery(Vec::new(), false).unwrap().is_empty());
    let error = run(
        &TiktokDeliveryNormalizer,
        "tiktok",
        IngestRawKind::Delivery,
        false,
        &json!({"code": 40001}),
    )
    .unwrap_err();
    assert!(error.detail.contains("no report list"), "{error}");
}

fn structure_of(payload: Value) -> Result<SourceStructure, NormalizeError> {
    run(
        &TiktokStructureNormalizer,
        "tiktok",
        IngestRawKind::Structure,
        false,
        &payload,
    )
    .map(structure)
}

fn campaign(id: &str, app_id: Option<&str>) -> Value {
    let mut row = json!({"campaign_id": id, "campaign_name": format!("Puzzle {id}"), "operation_status": "ENABLE"});
    if let Some(app_id) = app_id {
        row["app_id"] = json!(app_id);
    }
    row
}

fn ad(id: &str, campaign: &str, media: Value) -> Value {
    let mut row =
        json!({"ad_id": id, "ad_name": format!("Ad {id}"), "campaign_id": campaign, "operation_status": "DISABLE"});
    for (key, value) in media.as_object().unwrap() {
        row[key] = value.clone();
    }
    row
}

fn campaign_app(ad_group_apps: Value) -> Option<(String, Option<String>, Option<Os>)> {
    let mut row = campaign("9900000112001", Some("9900000115009"));
    row["ad_group_apps"] = ad_group_apps;
    let app = structure_of(json!({"campaigns": [row]})).unwrap().campaigns[0]
        .app
        .clone();
    app.map(|app| (app.platform_app_id, app.store_id, app.os))
}

#[test]
fn the_store_link_of_the_ad_groups_names_the_app_of_the_campaign() {
    let android = json!({"app_id": "9900000115001",
        "app_download_url": "https://play.google.com/store/apps/details?id=com.example.puzzle&hl=en"});
    let same_app = json!({"app_id": "9900000115001",
        "app_download_url": "https://play.google.com/store/apps/details?id=com.example.puzzle"});
    let without_link = json!({"app_id": "9900000115001"});
    let ios = json!({"app_id": "9900000115002",
        "app_download_url": "https://apps.apple.com/us/app/example/id6450000001"});
    let puzzle = Some((
        "9900000115001".to_owned(),
        Some("com.example.puzzle".to_owned()),
        Some(Os::Android),
    ));
    assert_eq!(campaign_app(json!([android])), puzzle);
    assert_eq!(campaign_app(json!([without_link, android, same_app])), puzzle);
    assert_eq!(
        campaign_app(json!([ios])),
        Some(("9900000115002".to_owned(), Some("6450000001".to_owned()), Some(Os::Ios)))
    );
}

#[test]
fn ad_groups_of_different_apps_leave_the_campaign_without_an_app() {
    let link = |package: &str| format!("https://play.google.com/store/apps/details?id={package}");
    let puzzle = json!({"app_id": "9900000115001", "app_download_url": link("com.example.puzzle")});
    let racer = json!({"app_id": "9900000115002", "app_download_url": link("com.example.racer")});
    assert_eq!(campaign_app(json!([puzzle, racer])), None);
    assert_eq!(campaign_app(json!([puzzle, {"app_id": "9900000115003"}])), None);
}

#[test]
fn ad_groups_without_a_usable_link_leave_only_a_platform_app_id() {
    let bare = |id: &str| Some((id.to_owned(), None, None));
    assert_eq!(
        campaign_app(json!([{"app_id": "9900000115001", "app_download_url": "https://example.test/app"}])),
        bare("9900000115001")
    );
    for nothing in [json!([]), json!(null), json!([{"app_id": ""}])] {
        assert_eq!(campaign_app(nothing), bare("9900000115009"));
    }
}

#[test]
fn a_campaign_names_its_app_by_the_platform_app_id_only() {
    let found =
        structure_of(json!({"campaigns": {"data": {"list": [campaign("9900000112001", Some("9900000115001"))]}}}))
            .unwrap();
    let campaign = &found.campaigns[0];
    assert_eq!(
        (campaign.name.as_str(), campaign.status.as_str()),
        ("Puzzle 9900000112001", "ENABLE")
    );
    let app = campaign.app.as_ref().unwrap();
    assert_eq!(
        (app.platform_app_id.as_str(), app.store_id.as_deref(), app.os),
        ("9900000115001", None, None)
    );
}

#[test]
fn a_campaign_without_an_app_id_has_no_app() {
    for app_id in [None, Some("")] {
        let found = structure_of(json!({"campaigns": [campaign("9900000112002", app_id)]})).unwrap();
        assert_eq!(found.campaigns[0].app, None);
    }
}

#[test]
fn an_ad_takes_its_video_id_or_first_image_as_platform_media_with_its_thumbnail() {
    let found = structure_of(json!({
        "campaigns": [campaign("9900000112001", None)],
        "ads": {"list": [
            ad("9900000113001", "9900000112001", json!({
                "video_id": "9900000116001",
                "video_cover_url": "https://cdn.example.test/c1.jpg"
            })),
            ad("9900000113002", "9900000112001", json!({
                "image_ids": ["9900000117001", "9900000117002"],
                "thumbnail_url": "https://cdn.example.test/c2.jpg"
            })),
            ad("9900000113003", "9900000112001", json!({"video_id": "9900000116002", "image_ids": ["9900000117003"]})),
            ad("9900000113004", "9900000112001", json!({}))
        ]}
    }))
    .unwrap();
    let refs: Vec<_> = found.ads.iter().map(|ad| ad.media_ref.as_deref()).collect();
    assert_eq!(
        refs,
        vec![
            Some("9900000116001"),
            Some("9900000117001"),
            Some("9900000116002"),
            None
        ]
    );
    let kinds: Vec<_> = found.media.iter().map(|media| media.kind).collect();
    assert_eq!(kinds, vec![MediaKind::Video, MediaKind::Image, MediaKind::Video]);
    assert_eq!(
        found.media[0].thumbnail_url.as_deref(),
        Some("https://cdn.example.test/c1.jpg")
    );
    assert_eq!(
        found.media[1].thumbnail_url.as_deref(),
        Some("https://cdn.example.test/c2.jpg")
    );
    assert_eq!(found.media[2].thumbnail_url, None);
    assert_eq!(
        (found.ads[0].status.as_str(), found.ads[0].campaign_external_id.as_str()),
        ("DISABLE", "9900000112001")
    );
}

#[test]
fn an_empty_structure_gives_no_row_and_missing_ids_are_errors() {
    let rows = run(
        &TiktokStructureNormalizer,
        "tiktok",
        IngestRawKind::Structure,
        false,
        &json!({"ads": {"list": []}}),
    )
    .unwrap();
    assert!(rows.is_empty());
    let error = structure_of(json!({"campaigns": [{"campaign_name": "no id"}]})).unwrap_err();
    assert_eq!(error.detail, "tiktok campaign 0 has no campaign_id");
    let error = structure_of(json!({"ads": [{"ad_id": "1"}]})).unwrap_err();
    assert_eq!(error.detail, "tiktok ad 0 has no campaign_id");
}

fn by_country(dimensions: Value) -> Result<Vec<SourceCountryDeliveryRow>, NormalizeError> {
    let mut row = report_row(
        json!({"ad_id": null, "stat_time_hour": null, "stat_time_day": "2026-12-12 00:00:00", "campaign_id": "77"}),
        json!({"campaign_id": null}),
    );
    for (key, value) in dimensions.as_object().unwrap() {
        row["dimensions"][key] = value.clone();
    }
    let rows = run(
        &TiktokDeliveryCountryNormalizer,
        "tiktok",
        IngestRawKind::DeliveryCountry,
        false,
        &json!({"code": 0, "message": "OK", "data": {"list": [row]}}),
    )?;
    Ok(rows
        .into_iter()
        .map(|row| match row {
            SourceRow::CountryDelivery(row) => row,
            other => panic!("expected a country delivery row, got {other:?}"),
        })
        .collect())
}

#[test]
fn a_country_row_goes_to_the_unallocated_ad_of_its_campaign() {
    let rows = by_country(json!({"country_code": "KR"})).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].country_code, "KR");
    let delivery = &rows[0].delivery;
    assert_eq!(delivery.ad_external_id, "unallocated:77");
    assert_eq!(delivery.campaign_external_id, "77");
    assert!(matches!(delivery.time, SourceTime::Day { .. }));
    assert_eq!(delivery.spend, "25.60".parse::<Decimal>().unwrap());
    assert_eq!((delivery.impressions, delivery.link_clicks), (4000, 120));
    assert_eq!((delivery.video_plays, delivery.hook_views), (Some(3000), Some(900)));
}

#[test]
fn a_country_tiktok_does_not_know_is_the_unknown_country() {
    assert_eq!(
        by_country(json!({"country_code": "None"})).unwrap()[0].country_code,
        "ZZ"
    );
    assert_eq!(by_country(json!({})).unwrap()[0].country_code, "ZZ");
}
