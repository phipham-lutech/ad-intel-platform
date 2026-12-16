pub mod account;
pub mod bus;
pub mod config;
pub mod consumer;
#[cfg(test)]
mod consumer_tests;
pub mod country;
pub mod decode;
pub mod error;
pub mod events;
pub mod finalize;
pub mod fx;
pub mod memory_bus;
pub mod mmp;
pub mod normalizer;
pub mod pipeline;
pub mod redis_bus;
pub mod rows;
pub mod runtime;
pub mod sink;
pub mod store;
pub mod structure;
pub mod structure_plan;
pub mod structure_store;
pub mod testing;
pub mod time;
pub mod validate;

pub use account::{AccountContext, AccountDirectory, PgAccountDirectory};
pub use bus::{BusError, DeadLetter, StreamBus, StreamEntry};
pub use config::{IngestConfig, IngestConfigError, R2Config};
pub use consumer::{Consumer, ConsumerSettings, TickStats};
pub use error::{ProcessError, Rejection, RowIssue, Transient};
pub use events::{EVENTS_STREAM, EventPublisher, RecordingEvents, RedisEventPublisher};
pub use fx::{FxRates, PgFxRates};
pub use normalizer::{NormalizeError, NormalizeInput, Normalizer, NormalizerRegistry};
pub use pipeline::{Pipeline, PipelineLimits};
pub use redis_bus::RedisStreamBus;
pub use rows::{
    CountryDeliveryFact, DeliveryFact, FactRow, NormalizedBatch, Os, SourceCountryDeliveryRow, SourceDeliveryRow,
    SourceRow, SourceTime, StructureFact, Warning,
};
pub use runtime::IngestRuntime;
pub use sink::{BatchSink, LogSink, SinkError};
pub use store::{ObjectStoreError, R2ObjectStore, RawObjectStore};
pub use structure::{MediaKind, PlatformApp, SourceAd, SourceCampaign, SourceMedia, SourceStructure, StructureBuilder};
pub use structure_store::{PgStructureStore, StructureReport, StructureSink, StructureStore};
