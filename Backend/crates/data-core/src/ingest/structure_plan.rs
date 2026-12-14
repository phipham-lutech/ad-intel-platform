use sqlx::types::Uuid;

use super::rows::Os;
use super::structure::PlatformApp;

// An App of the catalog, as far as matching a Campaign to it goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownApp {
    pub id: Uuid,
    pub store_id: String,
    pub os: Os,
}

// How a Campaign row already in the database got its App.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MappingSource {
    Platform,
    Manual,
}

impl MappingSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Platform => "platform",
            Self::Manual => "manual",
        }
    }

    pub fn parse(value: &str) -> Self {
        if value == "manual" {
            Self::Manual
        } else {
            Self::Platform
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoredMapping {
    pub app_id: Option<Uuid>,
    pub source: MappingSource,
}

// What the Campaign row must say about its App after this payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MappingPlan {
    pub app_id: Option<Uuid>,
    pub source: MappingSource,
    // A Campaign that already existed now has another App: its facts and rollup follow the new one (spec 7.5b).
    pub changed: bool,
    // An admin assigned the App by hand and the platform now names another one; the admin's choice stays.
    pub conflict: bool,
}

// The App of the catalog an Ad Platform's own app reference points to (spec 7.5b: automatic by the app ID the platform
// records in the Campaign). The platform app id is a Store ID for Google Play; for Meta and TikTok it is their own id
// and only a store link, when the payload has one, names the Store ID. A reference matches when exactly one App has that
// Store ID and, if the payload tells the OS, that OS. Anything else (no App, two Apps, an unknown id) leaves the
// Campaign unmapped for an admin to assign.
pub fn resolve_app(platform: &PlatformApp, apps: &[KnownApp]) -> Option<Uuid> {
    let candidates = platform
        .store_id
        .iter()
        .map(String::as_str)
        .chain(std::iter::once(platform.platform_app_id.as_str()));
    for candidate in candidates {
        let mut matching = apps
            .iter()
            .filter(|app| app.store_id == candidate && platform.os.is_none_or(|os| os == app.os));
        if let (Some(app), None) = (matching.next(), matching.next()) {
            return Some(app.id);
        }
    }
    None
}

// A manual assignment always wins. A platform assignment follows the platform, but a payload that names no App (or an
// App not in the catalog) does not erase what an earlier payload resolved.
pub fn plan_mapping(stored: Option<StoredMapping>, resolved: Option<Uuid>) -> MappingPlan {
    match stored {
        None => MappingPlan {
            app_id: resolved,
            source: MappingSource::Platform,
            changed: false,
            conflict: false,
        },
        Some(stored) if stored.source == MappingSource::Manual => MappingPlan {
            app_id: stored.app_id,
            source: MappingSource::Manual,
            changed: false,
            conflict: resolved.is_some() && resolved != stored.app_id,
        },
        Some(stored) => {
            let app_id = resolved.or(stored.app_id);
            MappingPlan {
                app_id,
                source: MappingSource::Platform,
                changed: app_id != stored.app_id,
                conflict: false,
            }
        }
    }
}

// The Apps a payload names well enough to add to the catalog: a store id (the Google Play package or the App Store
// number) and the OS, both read from the store link. A bare platform app id names no store, so it adds nothing. Each
// App comes once, in the order the payload first names it.
pub fn discoverable_apps<'a>(apps: impl IntoIterator<Item = &'a PlatformApp>) -> Vec<(String, Os)> {
    let mut found: Vec<(String, Os)> = Vec::new();
    for app in apps {
        if let (Some(store_id), Some(os)) = (app.store_id.as_ref(), app.os)
            && !found.iter().any(|(id, known)| id == store_id && *known == os)
        {
            found.push((store_id.clone(), os));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_app_with_a_store_id_and_an_os_is_discoverable_and_each_comes_once() {
        let named = [
            platform("1", Some("com.example.puzzle"), Some(Os::Android)),
            platform("2", Some("com.example.puzzle"), Some(Os::Android)),
            platform("3", Some("6450000001"), Some(Os::Ios)),
            platform("4", None, Some(Os::Ios)),
            platform("5", Some("com.example.racer"), None),
        ];

        assert_eq!(
            discoverable_apps(&named),
            vec![
                ("com.example.puzzle".to_owned(), Os::Android),
                ("6450000001".to_owned(), Os::Ios),
            ]
        );
    }

    fn app(id: u128, store_id: &str, os: Os) -> KnownApp {
        KnownApp {
            id: Uuid::from_u128(id),
            store_id: store_id.to_owned(),
            os,
        }
    }

    fn platform(app_id: &str, store_id: Option<&str>, os: Option<Os>) -> PlatformApp {
        PlatformApp {
            platform_app_id: app_id.to_owned(),
            store_id: store_id.map(str::to_owned),
            os,
        }
    }

    fn catalog() -> Vec<KnownApp> {
        vec![
            app(1, "com.example.puzzle", Os::Android),
            app(2, "com.example.puzzle", Os::Ios),
            app(3, "com.example.racer", Os::Android),
        ]
    }

    #[test]
    fn a_google_play_package_with_its_os_picks_that_app() {
        let found = resolve_app(
            &platform("com.example.puzzle", Some("com.example.puzzle"), Some(Os::Android)),
            &catalog(),
        );
        assert_eq!(found, Some(Uuid::from_u128(1)));
    }

    #[test]
    fn the_os_tells_two_apps_of_one_store_id_apart() {
        let ios = resolve_app(
            &platform("9900000017", Some("com.example.puzzle"), Some(Os::Ios)),
            &catalog(),
        );
        assert_eq!(ios, Some(Uuid::from_u128(2)));
    }

    #[test]
    fn a_store_id_shared_by_two_apps_without_an_os_stays_unmapped() {
        assert_eq!(
            resolve_app(&platform("com.example.puzzle", None, None), &catalog()),
            None
        );
    }

    #[test]
    fn a_store_id_of_one_app_matches_without_an_os() {
        assert_eq!(
            resolve_app(&platform("com.example.racer", None, None), &catalog()),
            Some(Uuid::from_u128(3))
        );
    }

    #[test]
    fn a_platform_specific_id_matches_nothing() {
        assert_eq!(resolve_app(&platform("9900000115001", None, None), &catalog()), None);
        assert_eq!(
            resolve_app(
                &platform("9900000016001", Some("com.example.unknown"), Some(Os::Android)),
                &catalog()
            ),
            None
        );
    }

    #[test]
    fn an_os_that_contradicts_the_store_id_matches_nothing() {
        assert_eq!(
            resolve_app(
                &platform("com.example.racer", Some("com.example.racer"), Some(Os::Ios)),
                &catalog()
            ),
            None
        );
    }

    fn stored(app: Option<u128>, source: MappingSource) -> Option<StoredMapping> {
        Some(StoredMapping {
            app_id: app.map(Uuid::from_u128),
            source,
        })
    }

    #[test]
    fn a_new_campaign_takes_what_the_platform_resolved() {
        let plan = plan_mapping(None, Some(Uuid::from_u128(1)));
        assert_eq!(
            (plan.app_id, plan.source, plan.changed, plan.conflict),
            (Some(Uuid::from_u128(1)), MappingSource::Platform, false, false)
        );
        assert_eq!(plan_mapping(None, None).app_id, None);
    }

    #[test]
    fn a_manual_assignment_is_kept_and_a_different_platform_app_is_a_conflict() {
        let plan = plan_mapping(stored(Some(1), MappingSource::Manual), Some(Uuid::from_u128(2)));
        assert_eq!(
            (plan.app_id, plan.source, plan.changed, plan.conflict),
            (Some(Uuid::from_u128(1)), MappingSource::Manual, false, true)
        );
    }

    #[test]
    fn a_manual_assignment_agreeing_with_the_platform_or_with_a_silent_platform_is_no_conflict() {
        for resolved in [Some(Uuid::from_u128(1)), None] {
            let plan = plan_mapping(stored(Some(1), MappingSource::Manual), resolved);
            assert_eq!((plan.source, plan.conflict), (MappingSource::Manual, false));
        }
    }

    #[test]
    fn a_platform_campaign_follows_the_platform_and_flags_a_change() {
        let plan = plan_mapping(stored(Some(1), MappingSource::Platform), Some(Uuid::from_u128(2)));
        assert_eq!((plan.app_id, plan.changed), (Some(Uuid::from_u128(2)), true));
        let first = plan_mapping(stored(None, MappingSource::Platform), Some(Uuid::from_u128(2)));
        assert_eq!((first.app_id, first.changed), (Some(Uuid::from_u128(2)), true));
        let same = plan_mapping(stored(Some(2), MappingSource::Platform), Some(Uuid::from_u128(2)));
        assert!(!same.changed);
    }

    #[test]
    fn a_silent_platform_does_not_erase_an_app_an_earlier_payload_resolved() {
        let plan = plan_mapping(stored(Some(1), MappingSource::Platform), None);
        assert_eq!((plan.app_id, plan.changed), (Some(Uuid::from_u128(1)), false));
    }

    #[test]
    fn mapping_source_round_trips_its_column_text() {
        assert_eq!(MappingSource::parse("manual"), MappingSource::Manual);
        assert_eq!(MappingSource::parse("platform"), MappingSource::Platform);
        assert_eq!(MappingSource::Manual.as_str(), "manual");
    }
}
