use std::collections::{HashMap, HashSet};

use super::error::RowIssue;
use super::rows::Os;
use super::validate::code;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum MediaKind {
    Video,
    Image,
    Playable,
}

impl MediaKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::Image => "image",
            Self::Playable => "playable",
        }
    }
}

// The App an Ad Platform records in a Campaign. `platform_app_id` is exactly what the platform reports (Meta
// promoted_object.application_id, Google App campaign app_id, TikTok app_id). `store_id` and `os` are filled only when
// the payload gives them away (a Play Store link, the app store of a Google App campaign); together they pick the row
// of `apps`. Without both, the Campaign stays unmapped until an admin assigns the App (spec 7.5b).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlatformApp {
    pub platform_app_id: String,
    pub store_id: Option<String>,
    pub os: Option<Os>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceCampaign {
    pub external_id: String,
    pub name: String,
    pub status: String,
    pub attribution_window: Option<String>,
    pub app: Option<PlatformApp>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceAd {
    pub external_id: String,
    pub campaign_external_id: String,
    pub name: String,
    pub status: String,
    pub media_ref: Option<String>,
    // A page on the Ad Platform that previews the Ad, when the platform gives one.
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceMedia {
    pub external_ref: String,
    pub kind: MediaKind,
    pub thumbnail_url: Option<String>,
}

// Campaign, Ad and Platform Media of one Ad Account as the platform lists them. Identity is the platform external id,
// never the name; every list is in payload order without repeats.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SourceStructure {
    pub campaigns: Vec<SourceCampaign>,
    pub ads: Vec<SourceAd>,
    pub media: Vec<SourceMedia>,
}

impl SourceStructure {
    pub fn is_empty(&self) -> bool {
        self.campaigns.is_empty() && self.ads.is_empty() && self.media.is_empty()
    }

    pub fn extend(&mut self, other: SourceStructure) {
        self.campaigns.extend(other.campaigns);
        self.ads.extend(other.ads);
        self.media.extend(other.media);
    }
}

// Collects structure while a normalizer walks a payload: the first sighting of a Campaign, Ad or Platform Media wins,
// later sightings only fill what the first one left empty, so the same entity listed under several rows is stored once.
#[derive(Debug, Default)]
pub struct StructureBuilder {
    structure: SourceStructure,
    campaigns: HashMap<String, usize>,
    ads: HashMap<String, usize>,
    media: HashMap<String, usize>,
}

impl StructureBuilder {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn campaign(&mut self, campaign: SourceCampaign) {
        match self.campaigns.get(&campaign.external_id) {
            Some(&at) => {
                let known = &mut self.structure.campaigns[at];
                known.app = known.app.take().or(campaign.app);
                known.attribution_window = known.attribution_window.take().or(campaign.attribution_window);
            }
            None => {
                self.campaigns
                    .insert(campaign.external_id.clone(), self.structure.campaigns.len());
                self.structure.campaigns.push(campaign);
            }
        }
    }

    pub fn ad(&mut self, ad: SourceAd) {
        match self.ads.get(&ad.external_id) {
            Some(&at) => {
                let known = &mut self.structure.ads[at];
                known.media_ref = known.media_ref.take().or(ad.media_ref);
                known.preview_url = known.preview_url.take().or(ad.preview_url);
            }
            None => {
                self.ads.insert(ad.external_id.clone(), self.structure.ads.len());
                self.structure.ads.push(ad);
            }
        }
    }

    pub fn media(&mut self, media: SourceMedia) {
        match self.media.get(&media.external_ref) {
            Some(&at) => {
                let known = &mut self.structure.media[at];
                known.thumbnail_url = known.thumbnail_url.take().or(media.thumbnail_url);
            }
            None => {
                self.media
                    .insert(media.external_ref.clone(), self.structure.media.len());
                self.structure.media.push(media);
            }
        }
    }

    pub fn finish(self) -> SourceStructure {
        self.structure
    }
}

// FR-ING-06 for structure: every entity has its id and no id repeats. An Ad may name a Campaign the payload does not
// list (a Campaign stored by an earlier payload); the store checks that against the database.
pub fn validate_structure(structure: &SourceStructure) -> Vec<RowIssue> {
    let mut issues = Vec::new();
    let mut seen = HashSet::new();
    for (index, campaign) in structure.campaigns.iter().enumerate() {
        if campaign.external_id.is_empty() {
            issues.push(RowIssue::new(
                index,
                "campaign.external_id",
                code::FIELD_MISSING,
                "campaign id is missing",
            ));
        } else if !seen.insert(campaign.external_id.as_str()) {
            issues.push(RowIssue::new(
                index,
                "campaign.external_id",
                code::DUPLICATE_ROW,
                format!("campaign {} is listed twice", campaign.external_id),
            ));
        }
    }
    let mut seen = HashSet::new();
    for (index, ad) in structure.ads.iter().enumerate() {
        if ad.external_id.is_empty() {
            issues.push(RowIssue::new(
                index,
                "ad.external_id",
                code::FIELD_MISSING,
                "ad id is missing",
            ));
        } else if !seen.insert(ad.external_id.as_str()) {
            issues.push(RowIssue::new(
                index,
                "ad.external_id",
                code::DUPLICATE_ROW,
                format!("ad {} is listed twice", ad.external_id),
            ));
        }
        if ad.campaign_external_id.is_empty() {
            issues.push(RowIssue::new(
                index,
                "ad.campaign_external_id",
                code::FIELD_MISSING,
                format!("ad {} names no campaign", ad.external_id),
            ));
        }
    }
    let mut seen = HashSet::new();
    for (index, media) in structure.media.iter().enumerate() {
        if media.external_ref.is_empty() {
            issues.push(RowIssue::new(
                index,
                "media.external_ref",
                code::FIELD_MISSING,
                "platform media reference is missing",
            ));
        } else if !seen.insert(media.external_ref.as_str()) {
            issues.push(RowIssue::new(
                index,
                "media.external_ref",
                code::DUPLICATE_ROW,
                format!("platform media {} is listed twice", media.external_ref),
            ));
        }
    }
    issues
}

#[cfg(test)]
mod tests {
    use super::*;

    fn campaign(id: &str) -> SourceCampaign {
        SourceCampaign {
            external_id: id.to_owned(),
            name: format!("Campaign {id}"),
            status: "ACTIVE".to_owned(),
            attribution_window: None,
            app: None,
        }
    }

    fn ad(id: &str, campaign: &str) -> SourceAd {
        SourceAd {
            external_id: id.to_owned(),
            campaign_external_id: campaign.to_owned(),
            name: format!("Ad {id}"),
            status: "ACTIVE".to_owned(),
            media_ref: None,
            preview_url: None,
        }
    }

    fn media(reference: &str, thumbnail: Option<&str>) -> SourceMedia {
        SourceMedia {
            external_ref: reference.to_owned(),
            kind: MediaKind::Video,
            thumbnail_url: thumbnail.map(str::to_owned),
        }
    }

    #[test]
    fn builder_keeps_the_first_sighting_and_fills_only_what_it_left_empty() {
        let mut builder = StructureBuilder::new();
        builder.campaign(campaign("c1"));
        let mut again = campaign("c1");
        again.name = "Renamed".to_owned();
        again.attribution_window = Some("7d_click".to_owned());
        again.app = Some(PlatformApp {
            platform_app_id: "app-1".to_owned(),
            store_id: Some("com.example.puzzle".to_owned()),
            os: Some(Os::Android),
        });
        builder.campaign(again);
        builder.ad(ad("a1", "c1"));
        let mut with_media = ad("a1", "c1");
        with_media.media_ref = Some("m1".to_owned());
        builder.ad(with_media);
        builder.media(media("m1", None));
        builder.media(media("m1", Some("https://cdn.example.test/m1.jpg")));
        let built = builder.finish();

        assert_eq!(built.campaigns.len(), 1);
        assert_eq!(built.campaigns[0].name, "Campaign c1");
        assert_eq!(built.campaigns[0].attribution_window.as_deref(), Some("7d_click"));
        assert_eq!(built.campaigns[0].app.as_ref().unwrap().platform_app_id, "app-1");
        assert_eq!(built.ads.len(), 1);
        assert_eq!(built.ads[0].media_ref.as_deref(), Some("m1"));
        assert_eq!(built.media.len(), 1);
        assert_eq!(
            built.media[0].thumbnail_url.as_deref(),
            Some("https://cdn.example.test/m1.jpg")
        );
    }

    #[test]
    fn a_consistent_structure_has_no_issue() {
        let structure = SourceStructure {
            campaigns: vec![campaign("c1")],
            ads: vec![ad("a1", "c1"), ad("a2", "c1")],
            media: vec![media("m1", None)],
        };
        assert!(validate_structure(&structure).is_empty());
    }

    #[test]
    fn empty_ids_and_repeats_are_all_reported() {
        let structure = SourceStructure {
            campaigns: vec![campaign(""), campaign("c1"), campaign("c1")],
            ads: vec![ad("a1", ""), ad("", "c1"), ad("a1", "c1")],
            media: vec![media("", None), media("m1", None), media("m1", None)],
        };
        let found: Vec<(&str, &str, usize)> = validate_structure(&structure)
            .iter()
            .map(|issue| (issue.field, issue.code, issue.row))
            .collect();
        assert_eq!(
            found,
            vec![
                ("campaign.external_id", code::FIELD_MISSING, 0),
                ("campaign.external_id", code::DUPLICATE_ROW, 2),
                ("ad.campaign_external_id", code::FIELD_MISSING, 0),
                ("ad.external_id", code::FIELD_MISSING, 1),
                ("ad.external_id", code::DUPLICATE_ROW, 2),
                ("media.external_ref", code::FIELD_MISSING, 0),
                ("media.external_ref", code::DUPLICATE_ROW, 2),
            ]
        );
    }

    #[test]
    fn an_ad_may_name_a_campaign_stored_by_an_earlier_payload() {
        let structure = SourceStructure {
            ads: vec![ad("a1", "c-stored-earlier")],
            ..SourceStructure::default()
        };
        assert!(validate_structure(&structure).is_empty());
    }

    #[test]
    fn extend_appends_every_list() {
        let mut left = SourceStructure {
            campaigns: vec![campaign("c1")],
            ..SourceStructure::default()
        };
        left.extend(SourceStructure {
            campaigns: vec![campaign("c2")],
            ads: vec![ad("a1", "c2")],
            media: vec![media("m1", None)],
        });
        assert_eq!((left.campaigns.len(), left.ads.len(), left.media.len()), (2, 1, 1));
        assert!(!left.is_empty());
        assert!(SourceStructure::default().is_empty());
    }
}
