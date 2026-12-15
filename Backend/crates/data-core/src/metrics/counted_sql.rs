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
