use std::io::{self, Write};
use std::sync::Arc;

use tracing::Subscriber;
use tracing_subscriber::EnvFilter;
use tracing_subscriber::fmt::MakeWriter;

use super::redact::{redact_line, secrets_from_env};

pub const SERVICE: &str = "data-core";

type Sink = Arc<dyn Fn() -> Box<dyn Write + Send> + Send + Sync>;

// Every event is formatted into one buffer by the json layer; the buffer is redacted line by line when the event is
// finished, so nothing reaches the sink unmasked whatever a call site put in its fields.
#[derive(Clone)]
pub struct RedactingMakeWriter {
    sink: Sink,
    secrets: Arc<Vec<String>>,
}

impl RedactingMakeWriter {
    pub fn new(secrets: Vec<String>, sink: Sink) -> Self {
        Self {
            sink,
            secrets: Arc::new(secrets),
        }
    }

    pub fn stdout(secrets: Vec<String>) -> Self {
        Self::new(secrets, Arc::new(|| Box::new(io::stdout())))
    }
}

pub struct RedactingWriter {
    inner: Box<dyn Write + Send>,
    secrets: Arc<Vec<String>>,
    pending: Vec<u8>,
}

impl RedactingWriter {
    fn emit(&mut self) -> io::Result<()> {
        if self.pending.is_empty() {
            return Ok(());
        }
        let text = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        for line in text.lines().filter(|line| !line.is_empty()) {
            let redacted = redact_line(line, &self.secrets, Some(SERVICE));
            self.inner.write_all(redacted.as_bytes())?;
            self.inner.write_all(b"\n")?;
        }
        self.inner.flush()
    }
}

impl Write for RedactingWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.pending.extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.emit()
    }
}

impl Drop for RedactingWriter {
    fn drop(&mut self) {
        let _ = self.emit();
    }
}

impl<'a> MakeWriter<'a> for RedactingMakeWriter {
    type Writer = RedactingWriter;

    fn make_writer(&'a self) -> Self::Writer {
        RedactingWriter {
            inner: (self.sink)(),
            secrets: Arc::clone(&self.secrets),
            pending: Vec::new(),
        }
    }
}

pub fn subscriber(writer: RedactingMakeWriter, filter: EnvFilter) -> impl Subscriber + Send + Sync {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(filter)
        .with_current_span(false)
        .with_span_list(false)
        .with_writer(writer)
        .finish()
}

pub fn default_filter() -> EnvFilter {
    EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"))
}

pub fn init() {
    let writer = RedactingMakeWriter::stdout(secrets_from_env(std::env::vars()));
    // A second initialisation (a test binary that already set a subscriber) is not an error worth stopping for.
    let _ = tracing::subscriber::set_global_default(subscriber(writer, default_filter()));
}
