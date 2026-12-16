// The SQL side of the counted revenue (ADR 0012). Which share of IAP and Subscription Revenue an App keeps depends on
// its settings and on the fee in force on the install day, so Postgres works out each Cohort row: the query joins the
// row `f` to its span of counted_revenue_shares, named `rs`, and sums counted_revenue_sql over the rows.

pub const COUNTED_SHARES_JOIN: &str = "LEFT JOIN counted_revenue_shares rs ON rs.app_id = f.app_id \
     AND f.install_date >= rs.valid_from AND f.install_date < rs.valid_to";

// The money of row `f` at the Cohort Age held by the SQL expression `age`.
pub fn counted_revenue_sql(age: &str) -> String {
    format!(
        "counted_revenue((f.ad_rev ->> {age})::numeric, (f.iap_rev ->> {age})::numeric, \
         (f.sub_rev ->> {age})::numeric, rs.iap_share, rs.sub_share)"
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Ad,
    Iap,
    Sub,
}

// The counted part of one stream of row `f` at the Cohort Age held by `age`: Ad Revenue whole, IAP and Subscription
// Revenue times their share, and 0 for a stream the App does not count, so it never holds the row back. Each part is
// rounded to 6 places as counted_revenue is, so the three parts sum to the counted revenue they split, give or take
// one rounding step per part.
pub fn counted_stream_sql(stream: Stream, age: &str) -> String {
    let (column, share) = match stream {
        Stream::Ad => return format!("round((f.ad_rev ->> {age})::numeric, 6)"),
        Stream::Iap => ("iap_rev", "rs.iap_share"),
        Stream::Sub => ("sub_rev", "rs.sub_share"),
    };
    format!("CASE WHEN coalesce({share}, 0) = 0 THEN 0 ELSE round((f.{column} ->> {age})::numeric * {share}, 6) END")
}
