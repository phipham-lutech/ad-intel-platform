use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::body::{Body, Bytes, to_bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tokio::sync::OnceCell;

// The body limit axum applies to its own extractors.
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

// The path and the body: the body names the Apps the user may see, so two users share an answer only when they may see
// the same Apps.
type Key = (String, Bytes);
type Answer = (StatusCode, HeaderMap, Bytes);
type Slot = Arc<OnceCell<Answer>>;

// Requests being answered right now. A second request that asks exactly the same waits for the answer of the first
// instead of running the same statements again, so many people opening one page cost as much as one of them. Nothing is
// kept once the answer is there: the next request reads the database again.
#[derive(Clone, Default)]
pub struct InFlight {
    slots: Arc<Mutex<HashMap<Key, Slot>>>,
}

impl InFlight {
    fn lock(&self) -> MutexGuard<'_, HashMap<Key, Slot>> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn join(&self, key: Key) -> Seat {
        let slot = self.lock().entry(key.clone()).or_default().clone();
        Seat {
            in_flight: self.clone(),
            key,
            slot,
        }
    }
}

// One waiting request. It leaves on drop, so a request whose caller hung up leaves too: the slot goes away with the
// answer or with the last request waiting for it.
struct Seat {
    in_flight: InFlight,
    key: Key,
    slot: Slot,
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut slots = self.in_flight.lock();
        let done = slots.get(&self.key).is_some_and(|held| {
            // Two owners: the map and this seat.
            Arc::ptr_eq(held, &self.slot) && (held.initialized() || Arc::strong_count(held) <= 2)
        });
        if done {
            slots.remove(&self.key);
        }
    }
}

pub async fn share(State(in_flight): State<InFlight>, request: Request, next: Next) -> Response {
    let (parts, body) = request.into_parts();
    let Ok(body) = to_bytes(body, MAX_BODY_BYTES).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    let seat = in_flight.join((format!("{} {}", parts.method, parts.uri), body.clone()));
    // When the request that is running the statements is dropped, the next one waiting runs its own.
    let (status, headers, bytes) = seat
        .slot
        .get_or_init(|| async move {
            let (parts, body) = next
                .run(Request::from_parts(parts, Body::from(body)))
                .await
                .into_parts();
            match to_bytes(body, usize::MAX).await {
                Ok(bytes) => (parts.status, parts.headers, bytes),
                Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, HeaderMap::new(), Bytes::new()),
            }
        })
        .await
        .clone();
    (status, headers, bytes).into_response()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    use axum::Router;
    use axum::middleware::from_fn_with_state;
    use axum::routing::post;
    use tower::ServiceExt;

    use super::*;

    const SLOW: Duration = Duration::from_millis(100);

    // A router whose handler takes 100 ms and answers which run it was, with the body it was sent.
    fn router() -> (Router, InFlight) {
        let runs = Arc::new(AtomicUsize::new(0));
        let in_flight = InFlight::default();
        let router = Router::new()
            .route(
                "/x",
                post(move |body: String| async move {
                    let run = runs.fetch_add(1, Ordering::SeqCst) + 1;
                    tokio::time::sleep(SLOW).await;
                    (StatusCode::ACCEPTED, [("x-run", run.to_string())], body)
                }),
            )
            .layer(from_fn_with_state(in_flight.clone(), share));
        (router, in_flight)
    }

    async fn ask(router: &Router, body: &'static str) -> (StatusCode, String, String) {
        let request = Request::post("/x").body(Body::from(body)).unwrap();
        let response = router.clone().oneshot(request).await.unwrap();
        let run = response.headers()["x-run"].to_str().unwrap().to_owned();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (status, run, String::from_utf8(bytes.to_vec()).unwrap())
    }

    #[tokio::test]
    async fn requests_that_ask_the_same_at_once_share_one_run() {
        let (router, in_flight) = router();
        let (a, b, c) = tokio::join!(ask(&router, "same"), ask(&router, "same"), ask(&router, "same"));
        assert_eq!(a, (StatusCode::ACCEPTED, "1".to_owned(), "same".to_owned()));
        assert_eq!((&b, &c), (&a, &a));
        assert!(in_flight.lock().is_empty());
    }

    #[tokio::test]
    async fn another_body_or_a_later_request_gets_a_run_of_its_own() {
        let (router, _) = router();
        let (a, b) = tokio::join!(ask(&router, "app a"), ask(&router, "app b"));
        assert_eq!((a.2.as_str(), b.2.as_str()), ("app a", "app b"));
        assert_ne!(a.1, b.1);
        assert_eq!(ask(&router, "app a").await.1, "3", "a finished answer is not kept");
    }

    #[tokio::test]
    async fn a_request_whose_caller_hangs_up_hands_over_to_the_next_one() {
        let (router, in_flight) = router();
        let (first, second) = tokio::join!(
            tokio::time::timeout(SLOW / 2, ask(&router, "same")),
            ask(&router, "same")
        );
        assert!(first.is_err());
        assert_eq!((second.1.as_str(), second.2.as_str()), ("2", "same"));

        let alone = tokio::time::timeout(SLOW / 2, ask(&router, "same")).await;
        assert!(alone.is_err());
        assert!(
            in_flight.lock().is_empty(),
            "an abandoned request leaves nothing behind"
        );
    }
}
