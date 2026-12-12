// Contract types generated from Backend/contracts/schemas. Regenerate with `pnpm contracts:gen`.

pub mod runtime;

mod generated;

pub use generated::*;
pub use runtime::{ConstraintError, Int, List, Text};

pub trait TypeVisitor {
    type Output;

    fn visit<T: serde::de::DeserializeOwned + serde::Serialize>(self) -> Self::Output;
}
