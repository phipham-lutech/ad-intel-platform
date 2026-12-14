use std::cmp::Ordering;

use contracts::common_v1::SortOrder;
use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::error::ApiError;

// Names are ranked by the first characters of their lowercase form: enough to order them for a person, and short enough
// for the cursor that carries the last value to stay inside its 512 character bound.
pub const NAME_KEY_CHARS: usize = 48;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SortValue {
    Number(Decimal),
    Text(String),
}

impl SortValue {
    pub fn name(name: &str) -> Self {
        Self::Text(name.to_lowercase().chars().take(NAME_KEY_CHARS).collect())
    }
}

// A row ready for ordering: its sort value (None when the metric is Pending or undefined), its id and the rest of its
// row key for ties, and the row itself. `unit` tells apart rows of one id, such as the Evaluation units of one Creative
// (Ad Platform, App, OS); it is empty where the id alone is the row key.
#[derive(Debug, Clone)]
pub struct Keyed<T> {
    pub id: Uuid,
    pub unit: String,
    pub key: Option<SortValue>,
    pub item: T,
}

struct Rank<'a> {
    key: &'a Option<SortValue>,
    id: &'a Uuid,
    unit: &'a str,
}

impl<T> Keyed<T> {
    fn rank(&self) -> Rank<'_> {
        Rank {
            key: &self.key,
            id: &self.id,
            unit: &self.unit,
        }
    }
}

fn compare(left: &Rank<'_>, right: &Rank<'_>, order: SortOrder) -> Ordering {
    let ranked = match (left.key, right.key) {
        // A row with no value comes last whichever way the sort runs.
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => {
            let ranked = a.cmp_value(b);
            if order == SortOrder::Desc {
                ranked.reverse()
            } else {
                ranked
            }
        }
    };
    ranked
        .then_with(|| left.id.cmp(right.id))
        .then_with(|| left.unit.cmp(right.unit))
}

impl SortValue {
    fn cmp_value(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Number(a), Self::Number(b)) => a.cmp(b),
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
            (Self::Number(_), Self::Text(_)) => Ordering::Less,
            (Self::Text(_), Self::Number(_)) => Ordering::Greater,
        }
    }
}

pub fn sort<T>(items: &mut [Keyed<T>], order: SortOrder) {
    items.sort_by(|a, b| compare(&a.rank(), &b.rank(), order));
}

// The position a page stopped at: the last row's sort value, id and unit, plus the sort it belongs to so a cursor
// cannot be replayed against another ordering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    pub field: String,
    pub order: SortOrder,
    pub key: Option<SortValue>,
    pub id: Uuid,
    pub unit: String,
}

const VERSION: &str = "2";

impl Position {
    fn rank(&self) -> Rank<'_> {
        Rank {
            key: &self.key,
            id: &self.id,
            unit: &self.unit,
        }
    }
}

impl Position {
    pub fn encode(&self) -> String {
        let order = if self.order == SortOrder::Desc { 'd' } else { 'a' };
        let key = match &self.key {
            None => "N".to_owned(),
            Some(SortValue::Number(number)) => format!("n{number}"),
            Some(SortValue::Text(text)) => format!("t{text}"),
        };
        let plain = format!(
            "{VERSION}|{}|{order}|{}|{}|{key}",
            self.field,
            self.id.simple(),
            self.unit
        );
        base64url(plain.as_bytes())
    }

    pub fn decode(cursor: &str, field: &str, order: SortOrder) -> Result<Self, ApiError> {
        let invalid = || ApiError::invalid("cursor is not valid for this query");
        let plain = unbase64url(cursor).ok_or_else(invalid)?;
        let mut parts = plain.splitn(6, '|');
        let (version, cursor_field, cursor_order, id, unit, key) = (
            parts.next().ok_or_else(invalid)?,
            parts.next().ok_or_else(invalid)?,
            parts.next().ok_or_else(invalid)?,
            parts.next().ok_or_else(invalid)?,
            parts.next().ok_or_else(invalid)?,
            parts.next().ok_or_else(invalid)?,
        );
        let wanted_order = if order == SortOrder::Desc { "d" } else { "a" };
        if version != VERSION || cursor_field != field || cursor_order != wanted_order {
            return Err(invalid());
        }
        let key = match key.split_at_checked(1) {
            Some(("N", "")) => None,
            Some(("n", number)) => Some(SortValue::Number(number.parse().map_err(|_| invalid())?)),
            Some(("t", text)) => Some(SortValue::Text(text.to_owned())),
            _ => return Err(invalid()),
        };
        Ok(Self {
            field: field.to_owned(),
            order,
            key,
            id: Uuid::parse_str(id).map_err(|_| invalid())?,
            unit: unit.to_owned(),
        })
    }
}

// The cursor travels as unpadded base64url: opaque, URL safe, and compact enough for a 48 character name and a unit key
// to stay inside the 512 character bound.
const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64url(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let group = chunk
            .iter()
            .enumerate()
            .fold(0u32, |group, (at, byte)| group | (u32::from(*byte) << (16 - 8 * at)));
        for at in 0..=chunk.len() {
            let index = (group >> (18 - 6 * at)) & 0x3f;
            if let Some(symbol) = usize::try_from(index).ok().and_then(|index| ALPHABET.get(index)) {
                text.push(char::from(*symbol));
            }
        }
    }
    text
}

fn unbase64url(text: &str) -> Option<String> {
    if text.len() % 4 == 1 {
        return None;
    }
    let mut bytes = Vec::with_capacity(text.len() / 4 * 3 + 2);
    for chunk in text.as_bytes().chunks(4) {
        let mut group = 0u32;
        for (at, symbol) in chunk.iter().enumerate() {
            let index = ALPHABET.iter().position(|candidate| candidate == symbol)?;
            group |= u32::try_from(index).ok()? << (18 - 6 * at);
        }
        let whole = chunk.len() - 1;
        // Bits past the last whole byte must be zero, so each cursor has exactly one spelling.
        if whole < 3 && group & (0xff_ffff >> (8 * whole)) != 0 {
            return None;
        }
        for at in 0..whole {
            bytes.push(u8::try_from((group >> (16 - 8 * at)) & 0xff).ok()?);
        }
    }
    String::from_utf8(bytes).ok()
}

// Rows that come after the cursor in the order the slice is sorted in. The slice must already be sorted.
pub fn after<'a, T>(items: &'a [Keyed<T>], position: &Position) -> &'a [Keyed<T>] {
    let start =
        items.partition_point(|item| compare(&item.rank(), &position.rank(), position.order) != Ordering::Greater);
    items.get(start..).unwrap_or(&[])
}

// One page of an already sorted list: the rows after the cursor, at most `limit` of them, and the position to resume
// from when more rows follow.
pub struct Page<'a, T> {
    pub items: &'a [Keyed<T>],
    pub next: Option<Position>,
}

pub fn page<'a, T>(
    sorted: &'a [Keyed<T>],
    after_position: Option<&Position>,
    limit: usize,
    field: &str,
    order: SortOrder,
) -> Page<'a, T> {
    let rest = after_position.map_or(sorted, |position| after(sorted, position));
    let items = rest.get(..limit).unwrap_or(rest);
    let next = match (rest.len() > items.len(), items.last()) {
        (true, Some(last)) => Some(Position {
            field: field.to_owned(),
            order,
            key: last.key.clone(),
            id: last.id,
            unit: last.unit.clone(),
        }),
        _ => None,
    };
    Page { items, next }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn num(text: &str) -> Option<SortValue> {
        Some(SortValue::Number(text.parse().unwrap()))
    }

    fn rows(values: &[(u128, Option<&str>)]) -> Vec<Keyed<u128>> {
        values
            .iter()
            .map(|(n, value)| Keyed {
                id: id(*n),
                unit: String::new(),
                key: value.and_then(num),
                item: *n,
            })
            .collect()
    }

    fn order_of(items: &[Keyed<u128>]) -> Vec<u128> {
        items.iter().map(|row| row.item).collect()
    }

    #[test]
    fn rows_without_a_value_come_last_in_both_directions() {
        let data = [(1, Some("5")), (2, None), (3, Some("9")), (4, Some("5")), (5, None)];
        let mut ascending = rows(&data);
        sort(&mut ascending, SortOrder::Asc);
        assert_eq!(order_of(&ascending), vec![1, 4, 3, 2, 5]);
        let mut descending = rows(&data);
        sort(&mut descending, SortOrder::Desc);
        assert_eq!(order_of(&descending), vec![3, 1, 4, 2, 5]);
    }

    #[test]
    fn a_cursor_resumes_after_its_row_including_inside_a_tie_and_in_the_null_tail() {
        let mut data = rows(&[(1, Some("5")), (2, None), (3, Some("9")), (4, Some("5")), (5, None)]);
        sort(&mut data, SortOrder::Desc);
        for (stop, expected) in [(0usize, vec![1, 4, 2, 5]), (2, vec![2, 5]), (3, vec![5]), (4, vec![])] {
            let last = &data[stop];
            let position = Position {
                field: "spend_usd".to_owned(),
                order: SortOrder::Desc,
                key: last.key.clone(),
                id: last.id,
                unit: String::new(),
            };
            assert_eq!(order_of(after(&data, &position)), expected, "after row {stop}");
        }
    }

    #[test]
    fn pages_walk_the_whole_list_once_and_stop() {
        let mut data = rows(&[
            (1, Some("5")),
            (2, None),
            (3, Some("9")),
            (4, Some("5")),
            (5, Some("1")),
        ]);
        sort(&mut data, SortOrder::Desc);
        let mut seen = Vec::new();
        let mut position: Option<Position> = None;
        let mut pages = 0;
        loop {
            let page = page(&data, position.as_ref(), 2, "spend_usd", SortOrder::Desc);
            seen.extend(order_of(page.items));
            pages += 1;
            match page.next {
                Some(next) => position = Some(next),
                None => break,
            }
        }
        assert_eq!(seen, vec![3, 1, 4, 5, 2]);
        assert_eq!(pages, 3);
    }

    #[test]
    fn a_list_that_fits_one_page_has_no_next_position() {
        let mut data = rows(&[(1, Some("5")), (2, Some("6"))]);
        sort(&mut data, SortOrder::Asc);
        assert!(page(&data, None, 2, "cpi", SortOrder::Asc).next.is_none());
        assert!(page(&data, None, 1, "cpi", SortOrder::Asc).next.is_some());
        assert!(page::<u128>(&[], None, 5, "cpi", SortOrder::Asc).items.is_empty());
    }

    #[test]
    fn a_cursor_of_a_row_that_has_since_disappeared_still_lands_in_the_right_place() {
        let mut data = rows(&[(1, Some("9")), (2, Some("7")), (3, Some("5"))]);
        sort(&mut data, SortOrder::Desc);
        let gone = Position {
            field: "roas".to_owned(),
            order: SortOrder::Desc,
            key: num("8"),
            id: id(99),
            unit: String::new(),
        };
        assert_eq!(order_of(after(&data, &gone)), vec![2, 3]);
    }

    #[test]
    fn a_cursor_survives_an_encode_and_decode_round_trip() {
        for key in [
            None,
            num("12.345"),
            num("-0.5"),
            Some(SortValue::name("Puzzle | Q4 | ĐÀ NẴNG")),
        ] {
            let position = Position {
                field: "cpi".to_owned(),
                order: SortOrder::Asc,
                key,
                id: id(7),
                unit: String::new(),
            };
            let decoded = Position::decode(&position.encode(), "cpi", SortOrder::Asc).unwrap();
            assert_eq!(decoded, position);
        }
    }

    #[test]
    fn a_cursor_of_another_sort_or_a_damaged_cursor_is_refused() {
        let position = Position {
            field: "cpi".to_owned(),
            order: SortOrder::Asc,
            key: num("1"),
            id: id(7),
            unit: String::new(),
        };
        let cursor = position.encode();
        assert!(Position::decode(&cursor, "roas", SortOrder::Asc).is_err());
        assert!(Position::decode(&cursor, "cpi", SortOrder::Desc).is_err());
        assert!(Position::decode("zz", "cpi", SortOrder::Asc).is_err());
        assert!(Position::decode("abc", "cpi", SortOrder::Asc).is_err());
        assert!(Position::decode(&cursor[..cursor.len() - 2], "cpi", SortOrder::Asc).is_err());
        assert!(Position::decode("", "cpi", SortOrder::Asc).is_err());
    }

    #[test]
    fn the_longest_cursor_stays_inside_its_contract_bound() {
        let name: String = "\u{10400}".repeat(200);
        let position = Position {
            field: "display_name".to_owned(),
            order: SortOrder::Desc,
            key: Some(SortValue::name(&name)),
            id: id(u128::MAX),
            unit: format!("google_ads:android:{}", id(u128::MAX).simple()),
        };
        assert!(position.encode().len() <= 512, "{}", position.encode().len());
    }

    #[test]
    fn names_rank_by_their_lowercase_prefix() {
        assert_eq!(SortValue::name("Alpha"), SortValue::name("aLPHA"));
        let SortValue::Text(text) = SortValue::name(&"a".repeat(100)) else {
            panic!("a name is text");
        };
        assert_eq!(text.chars().count(), NAME_KEY_CHARS);
    }

    #[test]
    fn rows_of_one_id_and_one_value_are_told_apart_by_their_unit_and_each_is_paged_once() {
        let unit_rows = |units: &[(&str, Option<&str>)]| -> Vec<Keyed<String>> {
            units
                .iter()
                .map(|(unit, value)| Keyed {
                    id: id(1),
                    unit: (*unit).to_owned(),
                    key: value.and_then(num),
                    item: (*unit).to_owned(),
                })
                .collect()
        };
        for order in [SortOrder::Asc, SortOrder::Desc] {
            let mut data = unit_rows(&[
                ("tiktok:ios", Some("5")),
                ("meta:android", Some("5")),
                ("meta:ios", None),
                ("tiktok:android", None),
            ]);
            sort(&mut data, order);
            let mut seen = Vec::new();
            let mut position: Option<Position> = None;
            loop {
                let page = page(&data, position.as_ref(), 1, "cpi", order);
                seen.extend(page.items.iter().map(|row| row.item.clone()));
                match page.next {
                    Some(next) => position = Some(Position::decode(&next.encode(), "cpi", order).unwrap()),
                    None => break,
                }
            }
            assert_eq!(seen, ["meta:android", "tiktok:ios", "meta:ios", "tiktok:android"]);
        }
    }

    #[test]
    fn a_cursor_keeps_its_unit_and_refuses_a_spelling_with_stray_bits() {
        let position = Position {
            field: "display_name".to_owned(),
            order: SortOrder::Asc,
            key: Some(SortValue::name("Twin")),
            id: id(4),
            unit: "meta:android:00000000000040008000000000000a1".to_owned(),
        };
        let cursor = position.encode();
        assert!(
            cursor
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        );
        assert_eq!(
            Position::decode(&cursor, "display_name", SortOrder::Asc).unwrap(),
            position
        );
        assert_eq!(base64url(b"ab"), "YWI");
        assert_eq!(unbase64url("YWI").as_deref(), Some("ab"));
        assert!(unbase64url("YWJ").is_none());
        assert!(unbase64url("Y").is_none());
        assert!(unbase64url("YW=").is_none());
    }
}
