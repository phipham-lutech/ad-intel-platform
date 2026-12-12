// Runs every example in Backend/contracts/schemas/examples through the generated serde types. The TS suite runs the
// same files through Ajv and Zod, so both languages must accept and reject exactly the same documents.

use std::fs;
use std::path::{Path, PathBuf};

use contracts::TypeVisitor;
use serde_json::{Map, Value};

fn examples_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/schemas/examples")
}

struct ExampleSet {
    module: String,
    type_name: String,
    valid: Map<String, Value>,
    invalid: Map<String, Value>,
}

fn load_sets() -> Vec<ExampleSet> {
    let mut modules: Vec<_> = fs::read_dir(examples_dir())
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    modules.sort();
    let mut sets = Vec::new();
    for module_dir in modules {
        let module = module_dir.file_name().unwrap().to_str().unwrap().to_owned();
        let mut files: Vec<_> = fs::read_dir(&module_dir).unwrap().map(|e| e.unwrap().path()).collect();
        files.sort();
        for file in files {
            let name = file.file_name().unwrap().to_str().unwrap();
            let Some(type_name) = name.strip_suffix(".examples.json") else {
                continue;
            };
            let mut raw: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
            let take = |raw: &mut Value, key: &str| match raw.get_mut(key).map(Value::take) {
                Some(Value::Object(map)) => map,
                _ => panic!("{name}: {key} must be an object"),
            };
            let valid = take(&mut raw, "valid");
            let invalid = take(&mut raw, "invalid");
            sets.push(ExampleSet {
                module: module.clone(),
                type_name: type_name.to_owned(),
                valid,
                invalid,
            });
        }
    }
    sets
}

fn decode_pointer(pointer: &str) -> Vec<String> {
    if pointer.is_empty() {
        return Vec::new();
    }
    pointer[1..]
        .split('/')
        .map(|t| t.replace("~1", "/").replace("~0", "~"))
        .collect()
}

fn apply_patch(base: &Value, ops: &[Value]) -> Value {
    let mut doc = base.clone();
    for op in ops {
        let kind = op["op"].as_str().unwrap();
        let mut tokens = decode_pointer(op["path"].as_str().unwrap());
        let value = op.get("value").cloned().unwrap_or(Value::Null);
        let Some(last) = tokens.pop() else {
            doc = value;
            continue;
        };
        let parent_pointer: String = tokens
            .iter()
            .map(|t| format!("/{}", t.replace('~', "~0").replace('/', "~1")))
            .collect();
        let parent = doc.pointer_mut(&parent_pointer).unwrap();
        match parent {
            Value::Array(items) => {
                let index = if last == "-" {
                    items.len()
                } else {
                    last.parse().unwrap()
                };
                match kind {
                    "remove" => {
                        items.remove(index);
                    }
                    "add" => items.insert(index, value),
                    _ => items[index] = value,
                }
            }
            Value::Object(map) => {
                if kind == "remove" {
                    map.remove(&last);
                } else {
                    map.insert(last, value);
                }
            }
            _ => panic!("patch path {} does not point into a container", op["path"]),
        }
    }
    doc
}

// The root pointer would overlap every path, so an error at the root only counts when the patch replaced the root.
fn pointers_overlap(reported: &str, patched: &str) -> bool {
    if reported.is_empty() || patched.is_empty() {
        return reported == patched;
    }
    reported == patched || reported.starts_with(&format!("{patched}/")) || patched.starts_with(&format!("{reported}/"))
}

fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| json_eq(p, q)),
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| json_eq(v, w)))
        }
        _ => a == b,
    }
}

enum Outcome {
    Accepted(Value),
    Rejected { pointer: String, message: String },
}

struct Parse<'a>(&'a str);

impl TypeVisitor for Parse<'_> {
    type Output = Outcome;

    fn visit<T: serde::de::DeserializeOwned + serde::Serialize>(self) -> Outcome {
        let mut de = serde_json::Deserializer::from_str(self.0);
        match serde_path_to_error::deserialize::<_, T>(&mut de) {
            Ok(parsed) => Outcome::Accepted(serde_json::to_value(parsed).unwrap()),
            Err(error) => {
                let outer = contracts::runtime::json_pointer(error.path());
                let full = error.inner().to_string();
                let (inner, message) = contracts::runtime::split_located(&full);
                let message = message.to_owned();
                let pointer = format!("{outer}{inner}{}", field_suffix(&message));
                Outcome::Rejected { pointer, message }
            }
        }
    }
}

// A missing field error is reported at the object that should hold the field; point at the field itself so the check
// below can tell it apart from an unrelated failure of the whole object.
fn field_suffix(message: &str) -> String {
    message
        .strip_prefix("missing field `")
        .and_then(|rest| rest.split_once('`'))
        .map_or_else(String::new, |(name, _)| {
            format!("/{}", name.replace('~', "~0").replace('/', "~1"))
        })
}

fn parse(module: &str, type_name: &str, doc: &Value) -> Outcome {
    let text = serde_json::to_string(doc).unwrap();
    contracts::with_type(module, type_name, Parse(&text))
        .unwrap_or_else(|| panic!("no generated Rust type {module}/{type_name}"))
}

#[test]
fn registry_lists_every_example_type() {
    let sets = load_sets();
    assert!(sets.len() > 20, "expected example sets, found {}", sets.len());
    for set in &sets {
        let known = contracts::TYPES
            .iter()
            .any(|(m, types)| *m == set.module && types.contains(&set.type_name.as_str()));
        assert!(known, "{}/{} has no generated Rust type", set.module, set.type_name);
    }
}

#[test]
fn valid_examples_are_accepted_and_round_trip() {
    let mut failures = Vec::new();
    let mut count = 0;
    for set in load_sets() {
        for (name, doc) in &set.valid {
            count += 1;
            let id = format!("{}/{}/{name}", set.module, set.type_name);
            match parse(&set.module, &set.type_name, doc) {
                Outcome::Accepted(back) if json_eq(&back, doc) => {}
                Outcome::Accepted(back) => failures.push(format!("{id}: round trip changed the document to {back}")),
                Outcome::Rejected { pointer, message } => {
                    failures.push(format!("{id}: rejected at {pointer}: {message}"))
                }
            }
        }
    }
    assert!(count > 40, "expected valid examples, found {count}");
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn invalid_examples_are_rejected_at_the_patched_path() {
    let mut failures = Vec::new();
    let mut count = 0;
    for set in load_sets() {
        for (name, case) in &set.invalid {
            count += 1;
            let id = format!("{}/{}/{name}", set.module, set.type_name);
            let base_name = case["base"].as_str().unwrap();
            let base = set
                .valid
                .get(base_name)
                .unwrap_or_else(|| panic!("{id}: unknown base {base_name}"));
            let ops = case["patch"].as_array().unwrap();
            let doc = apply_patch(base, ops);
            match parse(&set.module, &set.type_name, &doc) {
                Outcome::Accepted(_) => failures.push(format!("{id}: accepted {doc}")),
                Outcome::Rejected { pointer, message } => {
                    let hit = ops
                        .iter()
                        .any(|op| pointers_overlap(&pointer, op["path"].as_str().unwrap()));
                    if !hit {
                        failures.push(format!(
                            "{id}: rejected for an unrelated reason at {pointer}: {message}"
                        ));
                    }
                }
            }
        }
    }
    assert!(count > 100, "expected invalid examples, found {count}");
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
