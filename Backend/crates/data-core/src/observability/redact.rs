use std::sync::OnceLock;

use regex::Regex;
use serde_json::Value;

pub const REDACTED: &str = "[redacted]";

const MIN_SECRET_LENGTH: usize = 8;
const MAX_DEPTH: usize = 12;
const SENSITIVE_KEY_PARTS: [&str; 10] = [
    "authorization",
    "cookie",
    "password",
    "passwd",
    "secret",
    "token",
    "apikey",
    "privatekey",
    "credential",
    "sessionid",
];
const CREDENTIAL_PARAM: &str =
    "access_token|refresh_token|id_token|token|api[_-]?key|apikey|client_secret|secret|password|passwd|authorization";

fn rules() -> &'static [(Regex, String)] {
    static RULES: OnceLock<Vec<(Regex, String)>> = OnceLock::new();
    RULES.get_or_init(|| {
        let build = |pattern: String, replacement: String| (Regex::new(&pattern).expect("static pattern"), replacement);
        vec![
            build(
                r"(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}".to_owned(),
                format!("${{1}} {REDACTED}"),
            ),
            build(
                r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}".to_owned(),
                REDACTED.to_owned(),
            ),
            build(
                format!(r#"(?i)(["']?(?:{CREDENTIAL_PARAM})["']?\s*:\s*\\?")[^"\\]*(\\?")"#),
                format!("${{1}}{REDACTED}${{2}}"),
            ),
            build(
                format!(r#"(?i)\b((?:{CREDENTIAL_PARAM})=)[^&\s"']+"#),
                format!("${{1}}{REDACTED}"),
            ),
            build(r"\bsk-[A-Za-z0-9_-]{16,}".to_owned(), REDACTED.to_owned()),
            build(r"\bAIza[0-9A-Za-z_-]{20,}".to_owned(), REDACTED.to_owned()),
            build(r"\bEAA[A-Za-z0-9]{16,}".to_owned(), REDACTED.to_owned()),
        ]
    })
}

pub fn scrub(text: &str, secrets: &[String]) -> String {
    let mut result = text.to_owned();
    for (pattern, replacement) in rules() {
        result = pattern.replace_all(&result, replacement.as_str()).into_owned();
    }
    for secret in secrets {
        if secret.len() >= MIN_SECRET_LENGTH {
            result = result.replace(secret.as_str(), REDACTED);
        }
    }
    result
}

fn is_sensitive_key(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    SENSITIVE_KEY_PARTS.iter().any(|part| normalized.contains(part))
}

pub fn redact_value(value: &mut Value, secrets: &[String]) {
    redact_at(value, secrets, 0);
}

fn redact_at(value: &mut Value, secrets: &[String], depth: usize) {
    if depth >= MAX_DEPTH {
        *value = Value::String(REDACTED.to_owned());
        return;
    }
    match value {
        Value::String(text) => *text = scrub(text, secrets),
        Value::Array(items) => items.iter_mut().for_each(|item| redact_at(item, secrets, depth + 1)),
        Value::Object(members) => {
            for (key, member) in members.iter_mut() {
                let opaque = matches!(member, Value::String(_) | Value::Array(_) | Value::Object(_));
                if is_sensitive_key(key) && opaque {
                    *member = Value::String(REDACTED.to_owned());
                } else {
                    redact_at(member, secrets, depth + 1);
                }
            }
        }
        _ => {}
    }
}

// Last line of defense for log output: a line that is a json object is redacted member by member, anything else is
// scrubbed as text.
pub fn redact_line(line: &str, secrets: &[String], service: Option<&str>) -> String {
    match serde_json::from_str::<Value>(line) {
        Ok(mut value) => {
            redact_value(&mut value, secrets);
            if let (Some(service), Value::Object(members)) = (service, &mut value) {
                members
                    .entry("service")
                    .or_insert_with(|| Value::String(service.to_owned()));
            }
            value.to_string()
        }
        Err(_) => scrub(line, secrets),
    }
}

// Mirrors SECRET_ENV_NAME in @adintel/shared so both services mask the same variables.
const SECRET_ENV_PARTS: [&str; 11] = [
    "SECRET",
    "TOKEN",
    "PASSWORD",
    "PASSWD",
    "API_KEY",
    "APIKEY",
    "PRIVATE_KEY",
    "PRIVATEKEY",
    "CREDENTIAL",
    "ENCRYPTION_KEY",
    "ENCRYPTIONKEY",
];

// Values of credential-like and connection variables; they are masked wherever they appear in a log line.
pub fn secrets_from_env<I>(vars: I) -> Vec<String>
where
    I: IntoIterator<Item = (String, String)>,
{
    let mut found: Vec<String> = Vec::new();
    for (name, value) in vars {
        let upper = name.to_ascii_uppercase();
        let sensitive = SECRET_ENV_PARTS.iter().any(|part| upper.contains(part)) || upper.ends_with("_URL");
        if sensitive && !value.is_empty() && !found.contains(&value) {
            found.push(value);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const BEARER: &str = "Bearer abcdef1234567890SECRET";
    const JWT: &str = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk";

    #[test]
    fn masks_bearer_credentials_and_jwt_shaped_strings() {
        let text = scrub(&format!("failed with {BEARER} and {JWT}"), &[]);
        assert!(!text.contains("abcdef1234567890SECRET"));
        assert!(!text.contains("eyJhbGci"));
        assert!(text.contains(&format!("Bearer {REDACTED}")));
    }

    #[test]
    fn masks_credential_parameters_but_keeps_the_rest() {
        let text = scrub(
            "GET /v1/ads?access_token=EAAB12345678&fields=id,name&client_secret=s3cr3tvalue",
            &[],
        );
        assert_eq!(
            text,
            format!("GET /v1/ads?access_token={REDACTED}&fields=id,name&client_secret={REDACTED}")
        );
    }

    #[test]
    fn masks_json_members_embedded_in_a_message() {
        let text = scrub(r#"response {"refresh_token":"r-abcdef123456","ok":true}"#, &[]);
        assert!(!text.contains("r-abcdef123456"));
        assert!(text.contains(r#""ok":true"#));
    }

    #[test]
    fn masks_known_secret_values_wherever_they_appear() {
        let secrets = vec!["super-secret-value".to_owned(), "short".to_owned()];
        assert_eq!(
            scrub("used super-secret-value, short", &secrets),
            format!("used {REDACTED}, short")
        );
    }

    #[test]
    fn redacts_sensitive_members_by_name_at_any_depth() {
        let mut value = json!({
            "fields": { "message": "ok", "Authorization": "Bearer x", "nested": [{ "api_key": "k-123456789" }] },
            "attempts": 3,
            "token": null,
        });
        redact_value(&mut value, &[]);
        assert_eq!(value["fields"]["Authorization"], REDACTED);
        assert_eq!(value["fields"]["nested"][0]["api_key"], REDACTED);
        assert_eq!(value["fields"]["message"], "ok");
        assert_eq!(value["attempts"], 3);
        assert_eq!(value["token"], Value::Null);
    }

    #[test]
    fn redact_line_handles_json_and_plain_text_and_tags_the_service() {
        let json_line = redact_line(
            r#"{"level":"INFO","fields":{"password":"hunter2hunter2"}}"#,
            &[],
            Some("data-core"),
        );
        assert!(!json_line.contains("hunter2"));
        assert!(json_line.contains(r#""service":"data-core""#));
        let text_line = redact_line("panic: token=abc12345678 leaked", &[], Some("data-core"));
        assert_eq!(text_line, format!("panic: token={REDACTED} leaked"));
    }

    #[test]
    fn collects_credential_like_environment_values_only() {
        let vars = [
            ("DATA_CORE_HTTP_ADDR", "0.0.0.0:8081"),
            ("R2_SECRET_ACCESS_KEY", "r2-secret-value"),
            ("DATABASE_URL", "postgres://u:p@h/db"),
            ("EMPTY_TOKEN", ""),
            ("TWO_FACTOR_ENCRYPTION_KEY", "encryption-key-value"),
            ("ADS_MANAGEMENT_APIKEY", "apikey-value"),
            ("SIGNING_PRIVATEKEY", "private-key-value"),
        ]
        .map(|(k, v)| (k.to_owned(), v.to_owned()));
        let mut secrets = secrets_from_env(vars);
        secrets.sort();
        assert_eq!(
            secrets,
            vec![
                "apikey-value".to_owned(),
                "encryption-key-value".to_owned(),
                "postgres://u:p@h/db".to_owned(),
                "private-key-value".to_owned(),
                "r2-secret-value".to_owned(),
            ]
        );
    }
}
