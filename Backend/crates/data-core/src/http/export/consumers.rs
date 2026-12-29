use std::fmt::Write as _;

use aes_gcm::aead::OsRng;
use aes_gcm::aead::rand_core::RngCore;
use chrono::{DateTime, Utc};
use chrono_tz::Asia::Ho_Chi_Minh;
use ipnet::IpNet;
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;

use super::auth::{SecretKey, hash_api_key};

pub const COST_CONSUMER_COMMAND: &str = "cost-consumer";
const USAGE: &str = "usage: cost-consumer create --name NAME --ip IP[,IP...] --store STORE_ID[,STORE_ID...]\n       \
                     cost-consumer list\n       \
                     cost-consumer revoke --name NAME";
const KEY_PREFIX_LEN: usize = 9;
const LISTED_STORES: usize = 10;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConsumerCommand {
    Create(NewConsumer),
    List,
    Revoke { name: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewConsumer {
    pub name: String,
    pub networks: Vec<IpNet>,
    pub store_ids: Vec<String>,
}

// The only time both values exist in plain form: the database keeps the hash of one and the sealed form of the other.
pub struct IssuedKey {
    pub api_key: String,
    pub signing_secret: String,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ConsumerRow {
    pub name: String,
    pub key_prefix: String,
    pub status: String,
    pub networks: Vec<String>,
    pub store_ids: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
}

// Options take `--name X` and `--name=X`; `--ip` and `--store` take a comma-separated list and can be repeated.
pub fn parse_args<S: AsRef<str>>(args: impl IntoIterator<Item = S>) -> Result<ConsumerCommand, String> {
    let mut args = args.into_iter();
    let action = args.next().ok_or(USAGE)?;
    let action = action.as_ref();
    let allowed: &[&str] = match action {
        "create" => &["--name", "--ip", "--store"],
        "list" => &[],
        "revoke" => &["--name"],
        _ => return Err(format!("unknown action '{action}'\n{USAGE}")),
    };
    let mut name: Option<String> = None;
    let mut networks: Vec<IpNet> = Vec::new();
    let mut store_ids: Vec<String> = Vec::new();
    while let Some(arg) = args.next() {
        let arg = arg.as_ref();
        let (option, inline) = match arg.split_once('=') {
            Some((option, value)) => (option, Some(value.to_owned())),
            None => (arg, None),
        };
        if !allowed.contains(&option) {
            return Err(format!("unknown argument '{arg}'\n{USAGE}"));
        }
        let value = inline
            .or_else(|| args.next().map(|value| value.as_ref().to_owned()))
            .filter(|value| !value.trim().is_empty() && !value.starts_with("--"))
            .ok_or_else(|| format!("{option} needs a value"))?;
        match option {
            "--name" if name.is_some() => return Err("--name is given twice".to_owned()),
            "--name" => name = Some(value.trim().to_owned()),
            "--ip" => {
                for item in list_items(&value) {
                    push_once(&mut networks, parse_network(item)?);
                }
            }
            _ => {
                for item in list_items(&value) {
                    push_once(&mut store_ids, item.to_owned());
                }
            }
        }
    }
    if action == "list" {
        return Ok(ConsumerCommand::List);
    }
    let name = name.ok_or_else(|| format!("--name is required\n{USAGE}"))?;
    if action == "revoke" {
        return Ok(ConsumerCommand::Revoke { name });
    }
    if networks.is_empty() {
        return Err(format!("--ip is required\n{USAGE}"));
    }
    if store_ids.is_empty() {
        return Err(format!("--store is required\n{USAGE}"));
    }
    Ok(ConsumerCommand::Create(NewConsumer {
        name,
        networks,
        store_ids,
    }))
}

fn list_items(value: &str) -> impl Iterator<Item = &str> {
    value.split(',').map(str::trim).filter(|item| !item.is_empty())
}

fn push_once<T: PartialEq>(items: &mut Vec<T>, item: T) {
    if !items.contains(&item) {
        items.push(item);
    }
}

// A bare address means that one address. A range must be written with its network address, so a mistyped mask is
// refused instead of opening more addresses than intended.
pub(super) fn parse_network(value: &str) -> Result<IpNet, String> {
    let network = value
        .parse::<IpNet>()
        .or_else(|_| value.parse::<std::net::IpAddr>().map(IpNet::from))
        .map_err(|_| format!("'{value}' is not an IP address or a CIDR range"))?;
    if network.prefix_len() == 0 {
        return Err(format!("'{value}' would allow every address"));
    }
    if network.addr() != network.network() {
        return Err(format!(
            "'{value}' is not a network address; write {} for the range or {} for one address",
            network.trunc(),
            network.addr()
        ));
    }
    Ok(network)
}

pub async fn create(pool: &PgPool, key: &SecretKey, new: &NewConsumer) -> Result<IssuedKey, String> {
    let known: Vec<String> = sqlx::query_scalar("SELECT DISTINCT store_id FROM apps WHERE store_id = ANY($1)")
        .bind(&new.store_ids)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("cannot read the apps: {error}"))?;
    let unknown: Vec<&str> = new
        .store_ids
        .iter()
        .filter(|id| !known.contains(id))
        .map(String::as_str)
        .collect();
    if !unknown.is_empty() {
        return Err(format!(
            "no app has the Store ID {} (Android: package name; iOS: App Store number)",
            unknown.join(", ")
        ));
    }

    let issued = IssuedKey {
        api_key: format!("ck_{}", random_hex::<16>()),
        signing_secret: random_hex::<24>(),
    };
    let networks: Vec<String> = new.networks.iter().map(ToString::to_string).collect();
    let inserted = sqlx::query(
        "INSERT INTO cost_consumers (name, key_prefix, key_hash, signing_secret_ciphertext, ip_allowlist, store_ids) \
         VALUES ($1, $2, $3, $4, $5::text[]::cidr[], $6) ON CONFLICT (name) DO NOTHING",
    )
    .bind(&new.name)
    .bind(&issued.api_key[..KEY_PREFIX_LEN])
    .bind(hash_api_key(&issued.api_key))
    .bind(key.seal(issued.signing_secret.as_bytes())?)
    .bind(networks)
    .bind(&new.store_ids)
    .execute(pool)
    .await
    .map_err(|error| format!("cannot create the Cost Consumer: {error}"))?;
    if inserted.rows_affected() == 0 {
        return Err(format!(
            "a Cost Consumer named '{}' already exists (a revoked one keeps its name); use another name",
            new.name
        ));
    }
    Ok(issued)
}

pub async fn list(pool: &PgPool) -> Result<Vec<ConsumerRow>, String> {
    sqlx::query_as(
        "SELECT name, key_prefix, status, ip_allowlist::text[] AS networks, store_ids, created_at, last_used_at, \
         revoked_at FROM cost_consumers ORDER BY created_at, name",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| format!("cannot read the Cost Consumers: {error}"))
}

// The row stays, so the call log keeps pointing at the team that made each call.
pub async fn revoke(pool: &PgPool, name: &str) -> Result<(), String> {
    let revoked = sqlx::query(
        "UPDATE cost_consumers SET status = 'revoked', revoked_at = now() WHERE name = $1 AND status = 'active'",
    )
    .bind(name)
    .execute(pool)
    .await
    .map_err(|error| format!("cannot revoke the Cost Consumer: {error}"))?;
    if revoked.rows_affected() == 0 {
        return Err(format!("no active Cost Consumer is named '{name}'"));
    }
    Ok(())
}

// EXPORT_SECRET_KEY is needed only to seal a new signing secret, so list and revoke work without it.
pub async fn run(database_url: &str, secret_key: Option<&str>, command: ConsumerCommand) -> Result<String, String> {
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(database_url)
        .await
        .map_err(|error| format!("cannot connect to Postgres: {error}"))?;
    match command {
        ConsumerCommand::Create(new) => {
            let key = SecretKey::from_base64(secret_key.ok_or("EXPORT_SECRET_KEY is required to create a key")?)?;
            let issued = create(&pool, &key, &new).await?;
            Ok(created_text(&new, &issued))
        }
        ConsumerCommand::List => Ok(list_text(&list(&pool).await?)),
        ConsumerCommand::Revoke { name } => {
            revoke(&pool, &name).await?;
            Ok(format!(
                "Cost Consumer '{name}' revoked; its key is refused from now on."
            ))
        }
    }
}

fn created_text(new: &NewConsumer, issued: &IssuedKey) -> String {
    let networks: Vec<String> = new.networks.iter().map(ToString::to_string).collect();
    format!(
        "Cost Consumer '{}' created.\n  allowed IPs: {}\n  Store IDs:   {}\n\n\
         api_key={}\nsigning_secret={}\n\n\
         Copy both values now: they are shown only once and cannot be read back.",
        new.name,
        networks.join(", "),
        new.store_ids.join(", "),
        issued.api_key,
        issued.signing_secret
    )
}

fn list_text(rows: &[ConsumerRow]) -> String {
    if rows.is_empty() {
        return "No Cost Consumer yet.".to_owned();
    }
    let mut text = format!("{} Cost Consumer(s), times in Asia/Ho_Chi_Minh", rows.len());
    for row in rows {
        let _ = write!(
            text,
            "\n\n{} [{}]\n  key:         {}...\n  allowed IPs: {}\n  Store IDs:   {}\n  created:     {}\n  last used:   {}",
            row.name,
            row.status,
            row.key_prefix,
            row.networks.join(", "),
            stores_text(&row.store_ids),
            local_time(row.created_at),
            row.last_used_at.map_or_else(|| "never".to_owned(), local_time)
        );
        if let Some(at) = row.revoked_at {
            let _ = write!(text, "\n  revoked:     {}", local_time(at));
        }
    }
    text
}

fn stores_text(store_ids: &[String]) -> String {
    let shown = &store_ids[..store_ids.len().min(LISTED_STORES)];
    let mut text = shown.join(", ");
    if store_ids.len() > shown.len() {
        let _ = write!(text, " and {} more", store_ids.len() - shown.len());
    }
    text
}

fn local_time(at: DateTime<Utc>) -> String {
    at.with_timezone(&Ho_Chi_Minh).format("%Y-%m-%d %H:%M").to_string()
}

fn random_hex<const N: usize>() -> String {
    let mut bytes = [0u8; N];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn error(args: &[&str]) -> String {
        parse_args(args).unwrap_err()
    }

    #[test]
    fn create_reads_lists_repeats_and_both_option_forms() {
        let parsed = parse_args([
            "create",
            "--name=finance",
            "--ip",
            "203.0.113.10, 198.51.100.0/24",
            "--ip=203.0.113.10",
            "--store",
            "com.a,6450000001",
            "--store=com.b",
        ]);

        assert_eq!(
            parsed,
            Ok(ConsumerCommand::Create(NewConsumer {
                name: "finance".to_owned(),
                networks: vec!["203.0.113.10/32".parse().unwrap(), "198.51.100.0/24".parse().unwrap()],
                store_ids: vec!["com.a".to_owned(), "6450000001".to_owned(), "com.b".to_owned()],
            }))
        );
    }

    #[test]
    fn list_and_revoke_take_only_what_they_need() {
        assert_eq!(parse_args(["list"]), Ok(ConsumerCommand::List));
        assert_eq!(
            parse_args(["revoke", "--name", "finance"]),
            Ok(ConsumerCommand::Revoke {
                name: "finance".to_owned()
            })
        );
        assert!(error(&["list", "--name", "x"]).contains("--name"));
        assert!(error(&["revoke"]).contains("--name is required"));
        assert!(error(&["revoke", "--ip", "1.1.1.1"]).contains("--ip"));
    }

    #[test]
    fn a_missing_or_unknown_argument_is_named() {
        assert!(error(&[]).contains("usage:"));
        assert!(error(&["delete"]).contains("delete"));
        assert!(error(&["create", "--ip", "1.1.1.1", "--store", "a"]).contains("--name is required"));
        assert!(error(&["create", "--name", "x", "--store", "a"]).contains("--ip is required"));
        assert!(error(&["create", "--name", "x", "--ip", "1.1.1.1"]).contains("--store is required"));
        assert!(error(&["create", "--name", "--ip", "1.1.1.1"]).contains("--name needs a value"));
        assert!(error(&["create", "--name", "x", "--name", "y"]).contains("twice"));
    }

    #[test]
    fn a_long_store_list_is_cut_and_counted() {
        let ids: Vec<String> = (0..12).map(|n| format!("app{n}")).collect();
        assert!(stores_text(&ids).ends_with("app9 and 2 more"));
        assert_eq!(stores_text(&ids[..2]), "app0, app1");
    }

    #[test]
    fn an_unsafe_or_mistyped_address_is_refused() {
        assert!(parse_network("not-an-ip").unwrap_err().contains("not-an-ip"));
        assert!(parse_network("0.0.0.0/0").unwrap_err().contains("every address"));
        assert!(parse_network("203.0.113.10/24").unwrap_err().contains("203.0.113.0/24"));
        assert_eq!(parse_network("2001:db8::1").unwrap().to_string(), "2001:db8::1/128");
    }
}
