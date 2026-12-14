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

// A row ready for ordering: its sort value (None when the metric is Pending or undefined), its id for ties, and the
// row itself.
#[derive(Debug, Clone)]
pub struct Keyed<T> {
    pub id: Uuid,
    pub key: Option<SortValue>,
    pub item: T,
}

fn compare(left: (&Option<SortValue>, &Uuid), right: (&Option<SortValue>, &Uuid), order: SortOrder) -> Ordering {
    match (left.0, right.0) {
        // A row with no value comes last whichever way the sort runs.
        (None, None) => left.1.cmp(right.1),
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => {
            let ranked = a.cmp_value(b);
            let ranked = if order == SortOrder::Desc {
                ranked.reverse()
            } else {
                ranked
            };
            ranked.then_with(|| left.1.cmp(right.1))
        }
    }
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
    items.sort_by(|a, b| compare((&a.key, &a.id), (&b.key, &b.id), order));
}

// The position a page stopped at: the last row's sort value and id, plus the sort it belongs to so a cursor cannot be
// replayed against another ordering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    pub field: String,
    pub order: SortOrder,
    pub key: Option<SortValue>,
    pub id: Uuid,
}

const VERSION: &str = "1";

impl Position {
    pub fn encode(&self) -> String {
        let order = if self.order == SortOrder::Desc { 'd' } else { 'a' };
        let key = match &self.key {
            None => "N".to_owned(),
            Some(SortValue::Number(number)) => format!("n{number}"),
            Some(SortValue::Text(text)) => format!("t{text}"),
        };
        let plain = format!("{VERSION}|{}|{order}|{}|{key}", self.field, self.id.simple());
        plain.bytes().map(|byte| format!("{byte:02x}")).collect()
    }

    pub fn decode(cursor: &str, field: &str, order: SortOrder) -> Result<Self, ApiError> {
        let invalid = || ApiError::invalid("cursor is not valid for this query");
        let plain = unhex(cursor).ok_or_else(invalid)?;
        let mut parts = plain.splitn(5, '|');
        let (version, cursor_field, cursor_order, id, key) = (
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
        })
    }
}

fn unhex(text: &str) -> Option<String> {
    if !text.len().is_multiple_of(2) || !text.is_ascii() {
        return None;
    }
    let bytes: Option<Vec<u8>> = (0..text.len())
        .step_by(2)
        .map(|at| text.get(at..at + 2).and_then(|pair| u8::from_str_radix(pair, 16).ok()))
        .collect();
    String::from_utf8(bytes?).ok()
}

// Rows that come after the cursor in the order the slice is sorted in. The slice must already be sorted.
pub fn after<'a, T>(items: &'a [Keyed<T>], position: &Position) -> &'a [Keyed<T>] {
    let start = items.partition_point(|item| {
        compare((&item.key, &item.id), (&position.key, &position.id), position.order) != Ordering::Greater
    });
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
}
