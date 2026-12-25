use crate::ingest::rows::Os;

const PLAY_STORE: &str = "play.google.com";
const APP_STORE_HOSTS: [&str; 2] = ["apps.apple.com", "itunes.apple.com"];

// The Store ID and OS a store link names: the package of a Google Play link (`details?id=`), the number of an App Store
// link (`/app/<name>/id6450000001`).
pub(super) fn store_app(url: &str) -> (Option<String>, Option<Os>) {
    let without_scheme = url.split_once("://").map_or(url, |parts| parts.1);
    let (host_and_path, query) = without_scheme.split_once('?').unwrap_or((without_scheme, ""));
    let host = host_and_path.split('/').next().unwrap_or_default().to_ascii_lowercase();
    if host == PLAY_STORE {
        let package = query
            .split('&')
            .find_map(|pair| pair.strip_prefix("id="))
            .filter(|package| !package.is_empty())
            .map(str::to_owned);
        return (package, Some(Os::Android));
    }
    if APP_STORE_HOSTS.contains(&host.as_str()) {
        let number = host_and_path
            .rsplit('/')
            .find_map(|segment| segment.strip_prefix("id"))
            .filter(|digits| !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()))
            .map(str::to_owned);
        return (number, Some(Os::Ios));
    }
    (None, None)
}
