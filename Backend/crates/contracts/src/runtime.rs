// Constrained primitives used by the generated contract types. Each one validates during deserialization so a value
// of the type is always inside the JSON Schema bounds, and serializes back to the plain JSON value.

use std::fmt;
use std::ops::Deref;

use serde::de::{self, Deserializer, Visitor};
use serde::{Deserialize, Serialize, Serializer};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConstraintError(pub String);

impl fmt::Display for ConstraintError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ConstraintError {}

pub fn check_length(value: &str, min: usize, max: Option<usize>) -> Result<(), ConstraintError> {
    let length = value.chars().count();
    if length < min || max.is_some_and(|max| length > max) {
        let bound = max.map_or_else(|| format!("at least {min}"), |max| format!("{min}..{max}"));
        return Err(ConstraintError(format!(
            "string must have {bound} characters, got {length}"
        )));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Text<const MIN: usize, const MAX: usize>(String);

impl<const MIN: usize, const MAX: usize> Text<MIN, MAX> {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_inner(self) -> String {
        self.0
    }
}

impl<const MIN: usize, const MAX: usize> TryFrom<String> for Text<MIN, MAX> {
    type Error = ConstraintError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        check_length(&value, MIN, Some(MAX))?;
        Ok(Self(value))
    }
}

impl<const MIN: usize, const MAX: usize> Deref for Text<MIN, MAX> {
    type Target = str;

    fn deref(&self) -> &str {
        &self.0
    }
}

impl<const MIN: usize, const MAX: usize> Serialize for Text<MIN, MAX> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de, const MIN: usize, const MAX: usize> Deserialize<'de> for Text<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Self::try_from(String::deserialize(deserializer)?).map_err(de::Error::custom)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Int<const MIN: i64, const MAX: i64>(i64);

impl<const MIN: i64, const MAX: i64> Int<MIN, MAX> {
    pub fn get(self) -> i64 {
        self.0
    }
}

impl<const MIN: i64, const MAX: i64> TryFrom<i64> for Int<MIN, MAX> {
    type Error = ConstraintError;

    fn try_from(value: i64) -> Result<Self, Self::Error> {
        if value < MIN || value > MAX {
            return Err(ConstraintError(format!(
                "integer must be in {MIN}..={MAX}, got {value}"
            )));
        }
        Ok(Self(value))
    }
}

impl<const MIN: i64, const MAX: i64> Serialize for Int<MIN, MAX> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_i64(self.0)
    }
}

struct IntVisitor<const MIN: i64, const MAX: i64>;

impl<const MIN: i64, const MAX: i64> IntVisitor<MIN, MAX> {
    fn checked<E: de::Error>(value: i64) -> Result<Int<MIN, MAX>, E> {
        Int::try_from(value).map_err(E::custom)
    }
}

impl<'de, const MIN: i64, const MAX: i64> Visitor<'de> for IntVisitor<MIN, MAX> {
    type Value = Int<MIN, MAX>;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "an integer in {MIN}..={MAX}")
    }

    fn visit_i64<E: de::Error>(self, value: i64) -> Result<Self::Value, E> {
        Self::checked(value)
    }

    fn visit_u64<E: de::Error>(self, value: u64) -> Result<Self::Value, E> {
        let value = i64::try_from(value).map_err(|_| E::custom(format!("integer {value} is out of range")))?;
        Self::checked(value)
    }

    // JSON Schema treats 13.0 as the integer 13, and JavaScript cannot tell them apart.
    fn visit_f64<E: de::Error>(self, value: f64) -> Result<Self::Value, E> {
        const LIMIT: f64 = 9_007_199_254_740_992.0;
        if value.fract() != 0.0 || !value.is_finite() || value.abs() >= LIMIT {
            return Err(E::custom(format!("expected an integer, got {value}")));
        }
        Self::checked(value as i64)
    }
}

impl<'de, const MIN: i64, const MAX: i64> Deserialize<'de> for Int<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(IntVisitor::<MIN, MAX>)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct List<T, const MIN: usize, const MAX: usize>(Vec<T>);

impl<T, const MIN: usize, const MAX: usize> List<T, MIN, MAX> {
    pub fn into_inner(self) -> Vec<T> {
        self.0
    }
}

impl<T, const MIN: usize, const MAX: usize> TryFrom<Vec<T>> for List<T, MIN, MAX> {
    type Error = ConstraintError;

    fn try_from(value: Vec<T>) -> Result<Self, Self::Error> {
        if value.len() < MIN || value.len() > MAX {
            return Err(ConstraintError(format!(
                "array must have {MIN}..={MAX} items, got {}",
                value.len()
            )));
        }
        Ok(Self(value))
    }
}

impl<T, const MIN: usize, const MAX: usize> Deref for List<T, MIN, MAX> {
    type Target = [T];

    fn deref(&self) -> &[T] {
        &self.0
    }
}

impl<T: Serialize, const MIN: usize, const MAX: usize> Serialize for List<T, MIN, MAX> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

impl<'de, T: Deserialize<'de>, const MIN: usize, const MAX: usize> Deserialize<'de> for List<T, MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Self::try_from(Vec::<T>::deserialize(deserializer)?).map_err(de::Error::custom)
    }
}

pub fn check_range(value: f64, min: f64, max: f64) -> Result<f64, ConstraintError> {
    if !value.is_finite() || value < min || value > max {
        return Err(ConstraintError(format!("number must be in {min}..={max}, got {value}")));
    }
    Ok(value)
}

macro_rules! pattern_type {
    ($(#[$meta:meta])* $name:ident, $pattern:expr, $min:literal, $max:expr) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub struct $name(String);

        impl $name {
            pub const PATTERN: &'static str = $pattern;

            fn regex() -> &'static regex::Regex {
                static RE: std::sync::LazyLock<regex::Regex> =
                    std::sync::LazyLock::new(|| regex::Regex::new($pattern).expect("contract pattern compiles"));
                &RE
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }

            pub fn into_inner(self) -> String {
                self.0
            }
        }

        impl TryFrom<String> for $name {
            type Error = $crate::runtime::ConstraintError;

            fn try_from(value: String) -> Result<Self, Self::Error> {
                $crate::runtime::check_length(&value, $min, $max)?;
                if !Self::regex().is_match(&value) {
                    return Err($crate::runtime::ConstraintError(format!(
                        "{:?} does not match {}",
                        value,
                        stringify!($name)
                    )));
                }
                Ok(Self(value))
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_str(&self.0)
            }
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let value = <String as serde::Deserialize>::deserialize(deserializer)?;
                Self::try_from(value).map_err(serde::de::Error::custom)
            }
        }
    };
}

macro_rules! number_type {
    ($(#[$meta:meta])* $name:ident, $min:literal, $max:literal) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, PartialOrd)]
        pub struct $name(f64);

        impl $name {
            pub fn get(self) -> f64 {
                self.0
            }
        }

        impl TryFrom<f64> for $name {
            type Error = $crate::runtime::ConstraintError;

            fn try_from(value: f64) -> Result<Self, Self::Error> {
                $crate::runtime::check_range(value, $min, $max).map(Self)
            }
        }

        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_f64(self.0)
            }
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let value = <f64 as serde::Deserialize>::deserialize(deserializer)?;
                Self::try_from(value).map_err(serde::de::Error::custom)
            }
        }
    };
}

// A nested error message starts with "at <JSON Pointer>: " when the failing value sits below the value that reported
// it. Buffered values (the tagged union reads the whole object before it knows the variant) lose the deserializer
// path, so they carry the inner pointer in the message instead.
pub fn json_pointer(path: &serde_path_to_error::Path) -> String {
    path.iter()
        .filter_map(|segment| match segment {
            serde_path_to_error::Segment::Seq { index } => Some(format!("/{index}")),
            serde_path_to_error::Segment::Map { key } => {
                Some(format!("/{}", key.replace('~', "~0").replace('/', "~1")))
            }
            _ => None,
        })
        .collect()
}

pub fn split_located(message: &str) -> (&str, &str) {
    message
        .strip_prefix("at ")
        .filter(|rest| rest.starts_with('/'))
        .and_then(|rest| rest.split_once(": "))
        .unwrap_or(("", message))
}

pub fn located(pointer: &str, message: &str) -> String {
    let (inner, message) = split_located(message);
    let pointer = format!("{pointer}{inner}");
    if pointer.is_empty() {
        message.to_owned()
    } else {
        format!("at {pointer}: {message}")
    }
}

pub fn from_value_located<T: de::DeserializeOwned>(value: serde_json::Value) -> Result<T, String> {
    serde_path_to_error::deserialize(value)
        .map_err(|error| located(&json_pointer(error.path()), &error.inner().to_string()))
}

// Derived struct deserialization also accepts a positional JSON array, which JSON Schema rejects. Structs derive with
// `remote = "Self"` so the derived code becomes inherent functions, and this wrapper only lets JSON objects reach them.
macro_rules! object_only {
    ($name:ident) => {
        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                $name::serialize(self, serializer)
            }
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                struct ObjectVisitor;

                impl<'de> serde::de::Visitor<'de> for ObjectVisitor {
                    type Value = $name;

                    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                        f.write_str(concat!("a JSON object for ", stringify!($name)))
                    }

                    fn visit_map<A: serde::de::MapAccess<'de>>(self, map: A) -> Result<$name, A::Error> {
                        $name::deserialize(serde::de::value::MapAccessDeserializer::new(map))
                    }
                }

                deserializer.deserialize_map(ObjectVisitor)
            }
        }
    };
}

// Derived unit enums also accept the externally tagged map form ({"android": null}), which JSON Schema rejects, so
// enums read a plain JSON string and nothing else.
macro_rules! string_enum {
    ($(#[$meta:meta])* $name:ident { $($value:literal => $variant:ident,)+ }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum $name {
            $($variant,)+
        }

        impl $name {
            pub const VALUES: &'static [&'static str] = &[$($value),+];

            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $value,)+
                }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }

        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_str(self.as_str())
            }
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                struct StrVisitor;

                impl serde::de::Visitor<'_> for StrVisitor {
                    type Value = $name;

                    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                        f.write_str(concat!("a string value of ", stringify!($name)))
                    }

                    fn visit_str<E: serde::de::Error>(self, value: &str) -> Result<$name, E> {
                        match value {
                            $($value => Ok($name::$variant),)+
                            other => Err(E::unknown_variant(other, $name::VALUES)),
                        }
                    }
                }

                deserializer.deserialize_str(StrVisitor)
            }
        }
    };
}

// Variant structs keep their own tag field (a single value enum), so the union reads the tag, then hands the whole
// object to the matching struct; serde's internally tagged enums would strip the tag and trip deny_unknown_fields.
macro_rules! tagged_union {
    ($(#[$meta:meta])* $name:ident, $tag:literal, { $($value:literal => $variant:ident,)+ }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq)]
        pub enum $name {
            $($variant($variant),)+
        }

        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                match self {
                    $(Self::$variant(inner) => inner.serialize(serializer),)+
                }
            }
        }

        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                use serde::de::Error as _;
                let value = <serde_json::Map<String, serde_json::Value> as serde::Deserialize>::deserialize(deserializer)?;
                let tag = value.get($tag).map(|tag| tag.as_str().map(str::to_owned));
                let value = serde_json::Value::Object(value);
                match tag {
                    $(Some(Some(tag)) if tag == $value => {
                        $crate::runtime::from_value_located(value).map(Self::$variant).map_err(D::Error::custom)
                    })+
                    Some(Some(other)) => Err(D::Error::custom(format!("at /{}: unknown {} {other:?}", $tag, $tag))),
                    Some(None) => Err(D::Error::custom(format!("at /{}: expected a string", $tag))),
                    None => Err(D::Error::missing_field($tag)),
                }
            }
        }
    };
}

macro_rules! registry {
    ($($id:literal => $module:ident { $($ty:ident,)+ },)+) => {
        pub const TYPES: &[(&str, &[&str])] = &[$(($id, &[$(stringify!($ty)),+])),+];

        pub fn with_type<V: $crate::TypeVisitor>(module: &str, type_name: &str, visitor: V) -> Option<V::Output> {
            match (module, type_name) {
                $($(($id, stringify!($ty)) => Some(visitor.visit::<$module::$ty>()),)+)+
                _ => None,
            }
        }
    };
}

pub(crate) use {number_type, object_only, pattern_type, registry, string_enum, tagged_union};
