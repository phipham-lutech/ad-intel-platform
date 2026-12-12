use std::collections::BTreeMap;
use std::fmt;

// Below this many members a Peer Group is too small to rank anyone in; the Score stays NULL.
pub const MIN_PEER_SIZE: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Os {
    Android,
    Ios,
}

impl Os {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Android => "android",
            Self::Ios => "ios",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Level {
    Campaign,
    Creative,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Campaign => "campaign",
            Self::Creative => "creative",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum CohortAge {
    D0,
    D1,
    D3,
    D7,
    D14,
    D30,
}

impl CohortAge {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::D0 => "d0",
            Self::D1 => "d1",
            Self::D3 => "d3",
            Self::D7 => "d7",
            Self::D14 => "d14",
            Self::D30 => "d30",
        }
    }
}

// Who a subject is compared with: same App, OS, Ad Platform, Cohort Age and level. The Ad Platform is part of the
// key, so two Ad Platforms can never end up in the same group (their Hook Rates, for one, are not comparable).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct PeerGroupKey {
    pub app_id: String,
    pub os: Os,
    pub platform_code: String,
    pub cohort_age: CohortAge,
    pub level: Level,
}

// The text stored in evaluations.peer_group_key.
impl fmt::Display for PeerGroupKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}|{}|{}|{}|{}",
            self.app_id,
            self.os.as_str(),
            self.platform_code,
            self.cohort_age.as_str(),
            self.level.as_str()
        )
    }
}

// Splits items into Peer Groups. Every item lands in exactly one group, in the order it was given.
pub(crate) fn partition<T>(
    items: impl IntoIterator<Item = T>,
    key_of: impl Fn(&T) -> &PeerGroupKey,
) -> BTreeMap<PeerGroupKey, Vec<T>> {
    let mut groups: BTreeMap<PeerGroupKey, Vec<T>> = BTreeMap::new();
    for item in items {
        groups.entry(key_of(&item).clone()).or_default().push(item);
    }
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(platform: &str, os: Os) -> PeerGroupKey {
        PeerGroupKey {
            app_id: "app".to_string(),
            os,
            platform_code: platform.to_string(),
            cohort_age: CohortAge::D7,
            level: Level::Creative,
        }
    }

    #[test]
    fn display_lists_every_dimension_of_the_group() {
        assert_eq!(key("meta", Os::Ios).to_string(), "app|ios|meta|d7|creative");
    }

    #[test]
    fn partition_never_puts_two_ad_platforms_in_one_group() {
        let items = vec![
            (key("meta", Os::Android), 1),
            (key("tiktok", Os::Android), 2),
            (key("meta", Os::Android), 3),
            (key("google", Os::Android), 4),
            (key("tiktok", Os::Android), 5),
        ];

        let groups = partition(items, |(key, _)| key);

        assert_eq!(groups.len(), 3);
        for (group_key, members) in &groups {
            assert!(
                members
                    .iter()
                    .all(|(key, _)| key.platform_code == group_key.platform_code)
            );
        }
        let meta: Vec<i32> = groups[&key("meta", Os::Android)].iter().map(|(_, id)| *id).collect();
        assert_eq!(meta, vec![1, 3]);
    }

    #[test]
    fn partition_separates_os_cohort_age_and_level() {
        let mut other_age = key("meta", Os::Android);
        other_age.cohort_age = CohortAge::D3;
        let mut other_level = key("meta", Os::Android);
        other_level.level = Level::Campaign;
        let items = vec![
            key("meta", Os::Android),
            key("meta", Os::Ios),
            other_age,
            other_level,
            key("meta", Os::Android),
        ];

        let groups = partition(items, |key| key);

        assert_eq!(groups.len(), 4);
    }
}
