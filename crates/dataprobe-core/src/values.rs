//! Lossless JSON values and schema metadata for both transports.
use crate::model::Field;
use anyhow::{ensure, Result};
use arrow::{array::*, datatypes::DataType, util::display::array_value_to_string};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{cmp::Ordering, collections::BTreeMap};

pub fn field(field: &arrow::datatypes::Field) -> Field {
    let children = match field.data_type() {
        DataType::Struct(fields) => fields.iter().map(|f| self::field(f)).collect(),
        DataType::List(f)
        | DataType::LargeList(f)
        | DataType::FixedSizeList(f, _)
        | DataType::Map(f, _) => vec![self::field(f)],
        _ => vec![],
    };
    Field {
        name: field.name().clone(),
        data_type: field.data_type().to_string(),
        nullable: field.is_nullable(),
        children,
    }
}

pub fn value(array: &dyn Array, row: usize) -> Value {
    if array.is_null(row) {
        return Value::Null;
    }
    match array.data_type() {
        DataType::Struct(fields) => {
            let a = array.as_any().downcast_ref::<StructArray>().unwrap();
            fields
                .iter()
                .enumerate()
                .map(|(i, f)| (f.name().clone(), value(a.column(i).as_ref(), row)))
                .collect()
        }
        DataType::List(_) => list_value(
            array
                .as_any()
                .downcast_ref::<ListArray>()
                .unwrap()
                .value(row),
        ),
        DataType::LargeList(_) => list_value(
            array
                .as_any()
                .downcast_ref::<LargeListArray>()
                .unwrap()
                .value(row),
        ),
        DataType::FixedSizeList(_, _) => list_value(
            array
                .as_any()
                .downcast_ref::<FixedSizeListArray>()
                .unwrap()
                .value(row),
        ),
        DataType::Boolean => json!(array
            .as_any()
            .downcast_ref::<BooleanArray>()
            .unwrap()
            .value(row)),
        DataType::Int8
        | DataType::Int16
        | DataType::Int32
        | DataType::UInt8
        | DataType::UInt16
        | DataType::UInt32
        | DataType::Float32
        | DataType::Float64 => {
            let text = array_value_to_string(array, row).unwrap_or_default();
            serde_json::from_str(&text).unwrap_or(Value::String(text))
        }
        // Arrow types accompany these strings, keeping integer/decimal precision intact.
        _ => Value::String(array_value_to_string(array, row).unwrap_or_default()),
    }
}

fn list_value(array: ArrayRef) -> Value {
    Value::Array((0..array.len()).map(|i| value(array.as_ref(), i)).collect())
}

pub fn rows(batch: &RecordBatch) -> Vec<BTreeMap<String, Value>> {
    (0..batch.num_rows())
        .map(|row| {
            batch
                .schema()
                .fields()
                .iter()
                .enumerate()
                .map(|(i, f)| (f.name().clone(), value(batch.column(i).as_ref(), row)))
                .collect()
        })
        .collect()
}

/// Search, conditions and sort that narrow a retained result's rows. They never rerun Cypher.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowQuery {
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub conditions: Vec<RowCondition>,
    #[serde(default)]
    pub sort: Option<RowSort>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowCondition {
    pub field: String,
    pub operator: RowOperator,
    #[serde(default)]
    pub value: String,
}

/// The same operators as the graph view's property conditions.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RowOperator {
    Equals,
    Contains,
    Greater,
    Less,
    Null,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowSort {
    pub field: String,
    #[serde(default)]
    pub descending: bool,
}

/// Indices of the rows that match `query`, in its sort order (stable, so ties keep query order).
pub fn select_rows(
    rows: &[BTreeMap<String, Value>],
    columns: &[&str],
    query: &RowQuery,
) -> Result<Vec<usize>> {
    ensure!(
        query.search.chars().count() <= 1000,
        "Search text exceeds 1,000 characters"
    );
    ensure!(
        query.conditions.len() <= columns.len(),
        "At most one row condition per column is allowed"
    );
    let known = |field: &str| columns.contains(&field);
    for condition in &query.conditions {
        ensure!(
            known(&condition.field),
            "Unknown column: {}",
            condition.field
        );
    }
    if let Some(sort) = &query.sort {
        ensure!(known(&sort.field), "Unknown column: {}", sort.field);
    }
    let term = query.search.to_lowercase();
    let mut matched: Vec<usize> = (0..rows.len())
        .filter(|&i| {
            let row = &rows[i];
            (term.is_empty() || row.values().any(|v| contains(v, &term)))
                && query
                    .conditions
                    .iter()
                    .all(|c| matches(row.get(&c.field).unwrap_or(&Value::Null), c))
        })
        .collect();
    if let Some(sort) = &query.sort {
        let mut keyed: Vec<_> = matched
            .into_iter()
            .map(|i| {
                (
                    i,
                    SortKey::of(rows[i].get(&sort.field).unwrap_or(&Value::Null)),
                )
            })
            .collect();
        keyed.sort_by(|(_, a), (_, b)| a.compare(b, sort.descending));
        matched = keyed.into_iter().map(|(i, _)| i).collect();
    }
    Ok(matched)
}

/// Strings, numbers and booleans as text. Containers are JSON.
fn text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// True when any scalar inside `value` contains `term` (already lowercase). Object keys are not searched.
fn contains(value: &Value, term: &str) -> bool {
    match value {
        Value::Null => false,
        Value::Array(items) => items.iter().any(|v| contains(v, term)),
        Value::Object(map) => map.values().any(|v| contains(v, term)),
        scalar => text(scalar).to_lowercase().contains(term),
    }
}

fn matches(value: &Value, condition: &RowCondition) -> bool {
    if matches!(condition.operator, RowOperator::Null) {
        return value.is_null();
    }
    if value.is_null() {
        return false;
    }
    match condition.operator {
        // Numbers match by value (a Float64 1.0 equals `1`, as the table shows it); strings by text.
        RowOperator::Equals if value.is_number() => {
            compare_numbers(value, &condition.value) == Some(Ordering::Equal)
        }
        RowOperator::Equals => text(value) == condition.value,
        RowOperator::Contains => contains(value, &condition.value.to_lowercase()),
        RowOperator::Greater => compare_numbers(value, &condition.value) == Some(Ordering::Greater),
        RowOperator::Less => compare_numbers(value, &condition.value) == Some(Ordering::Less),
        RowOperator::Null => unreachable!(),
    }
}

/// Plain decimal text (Int64 and Decimal values travel as strings) compares exactly at any
/// length; other numbers, such as exponent forms, compare as f64.
fn compare_numbers(value: &Value, rule: &str) -> Option<Ordering> {
    let left = number_text(value)?;
    if let (Some(a), Some(b)) = (Decimal::parse(&left), Decimal::parse(rule.trim())) {
        return Some(a.cmp(&b));
    }
    let a = finite(&left)?;
    let b = finite(rule.trim())?;
    a.partial_cmp(&b)
}

fn number_text(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) => Some(s.clone()),
        _ => None,
    }
}

fn finite(text: &str) -> Option<f64> {
    text.parse::<f64>().ok().filter(|f| f.is_finite())
}

/// An exact decimal of any length: sign, integer digits without leading zeros and fraction
/// digits without trailing zeros, so equal values have equal parts.
#[derive(PartialEq, Eq)]
struct Decimal {
    negative: bool,
    whole: String,
    fraction: String,
}

impl Decimal {
    fn parse(text: &str) -> Option<Self> {
        let (negative, digits) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
        let digit = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
        if whole.is_empty() && fraction.is_empty() || !digit(whole) || !digit(fraction) {
            return None;
        }
        let whole = whole.trim_start_matches('0');
        let fraction = fraction.trim_end_matches('0');
        Some(Self {
            negative: negative && !(whole.is_empty() && fraction.is_empty()),
            whole: whole.into(),
            fraction: fraction.into(),
        })
    }
}

impl Ord for Decimal {
    fn cmp(&self, other: &Self) -> Ordering {
        // Without leading zeros a longer whole part is larger; fraction digits compare
        // left to right, and without trailing zeros a longer equal prefix is larger.
        let magnitude = || {
            self.whole
                .len()
                .cmp(&other.whole.len())
                .then_with(|| self.whole.cmp(&other.whole))
                .then_with(|| self.fraction.cmp(&other.fraction))
        };
        match (self.negative, other.negative) {
            (false, true) => Ordering::Greater,
            (true, false) => Ordering::Less,
            (false, false) => magnitude(),
            (true, true) => magnitude().reverse(),
        }
    }
}

impl PartialOrd for Decimal {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// A total order for sorting: numbers, then text, then nulls (last in both directions).
/// Numbers order by f64 first, so exact decimals only break ties and the order stays total.
enum SortKey {
    Number(f64, Option<Decimal>),
    Text(String, String),
    Null,
}

impl SortKey {
    fn of(value: &Value) -> Self {
        if value.is_null() {
            return Self::Null;
        }
        if let Some(number) = number_text(value).and_then(|t| finite(&t).map(|f| (t, f))) {
            return Self::Number(number.1, Decimal::parse(&number.0));
        }
        let text = text(value);
        Self::Text(text.to_lowercase(), text)
    }

    fn rank(&self) -> u8 {
        match self {
            Self::Number(..) => 0,
            Self::Text(..) => 1,
            Self::Null => 2,
        }
    }

    fn compare(&self, other: &Self, descending: bool) -> Ordering {
        let order = match (self, other) {
            (Self::Null, _) | (_, Self::Null) => return self.rank().cmp(&other.rank()),
            (Self::Number(a, x), Self::Number(b, y)) => a.total_cmp(b).then_with(|| match (x, y) {
                (Some(x), Some(y)) => x.cmp(y),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => Ordering::Equal,
            }),
            (Self::Text(a, x), Self::Text(b, y)) => a.cmp(b).then_with(|| x.cmp(y)),
            _ => self.rank().cmp(&other.rank()),
        };
        if descending {
            order.reverse()
        } else {
            order
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(values: &[Value]) -> Vec<BTreeMap<String, Value>> {
        values
            .iter()
            .map(|v| serde_json::from_value(v.clone()).unwrap())
            .collect()
    }
    fn select(rows: &[BTreeMap<String, Value>], query: Value) -> Result<Vec<usize>> {
        select_rows(
            rows,
            &["name", "age", "p"],
            &serde_json::from_value(query).unwrap(),
        )
    }

    #[test]
    fn search_reads_nested_values_but_not_keys() {
        let data = rows(&[
            json!({"name":"Ada","age":"36","p":{"type":"Person","properties":{"city":"London"}}}),
            json!({"name":"Bob","age":"7","p":null}),
        ]);
        assert_eq!(select(&data, json!({"search":"lond"})).unwrap(), vec![0]);
        assert_eq!(select(&data, json!({"search":"BOB"})).unwrap(), vec![1]);
        assert!(select(&data, json!({"search":"properties"}))
            .unwrap()
            .is_empty());
        assert_eq!(select(&data, json!({})).unwrap(), vec![0, 1]);
    }

    #[test]
    fn conditions_compare_integers_exactly() {
        let data = rows(&[
            json!({"name":"a","age":"9007199254740993"}),
            json!({"name":"b","age":"9007199254740992"}),
            json!({"name":"c","age":null}),
            json!({"name":"d","age":12.5}),
        ]);
        let greater =
            json!({"conditions":[{"field":"age","operator":"greater","value":"9007199254740992"}]});
        assert_eq!(select(&data, greater).unwrap(), vec![0]);
        let less = json!({"conditions":[{"field":"age","operator":"less","value":"13"}]});
        assert_eq!(select(&data, less).unwrap(), vec![3]);
        let null = json!({"conditions":[{"field":"age","operator":"null"}]});
        assert_eq!(select(&data, null).unwrap(), vec![2]);
        let equals = json!({"conditions":[{"field":"name","operator":"equals","value":"b"}]});
        assert_eq!(select(&data, equals).unwrap(), vec![1]);
        let both = json!({"conditions":[
            {"field":"age","operator":"greater","value":"10"},
            {"field":"name","operator":"contains","value":"D"}]});
        assert_eq!(select(&data, both).unwrap(), vec![3]);
        let decimals = rows(&[
            json!({"name":"a","age":"9007199254740992.01"}),
            json!({"name":"b","age":"9007199254740992.00"}),
            json!({"name":"c","age":"-0.50"}),
        ]);
        let above =
            json!({"conditions":[{"field":"age","operator":"greater","value":"9007199254740992"}]});
        assert_eq!(select(&decimals, above).unwrap(), vec![0]);
        let negative = json!({"conditions":[{"field":"age","operator":"less","value":"-0.4"}]});
        assert_eq!(select(&decimals, negative).unwrap(), vec![2]);
        let sorted = json!({"sort":{"field":"age","descending":true}});
        assert_eq!(select(&decimals, sorted).unwrap(), vec![0, 1, 2]);
        let floats = rows(&[
            json!({"name":"007","age":1.0}),
            json!({"name":"7","age":1.5}),
        ]);
        let one = json!({"conditions":[{"field":"age","operator":"equals","value":"1"}]});
        assert_eq!(select(&floats, one).unwrap(), vec![0]);
        let code = json!({"conditions":[{"field":"name","operator":"equals","value":"7"}]});
        assert_eq!(select(&floats, code).unwrap(), vec![1]);
        let text = json!({"conditions":[{"field":"name","operator":"greater","value":"a"}]});
        assert!(select(&data, text).unwrap().is_empty());
    }

    #[test]
    fn sort_orders_numbers_then_text_with_nulls_last() {
        let data = rows(&[
            json!({"name":"b","age":"10"}),
            json!({"name":"a","age":null}),
            json!({"name":"C","age":"9007199254740993"}),
            json!({"name":"d","age":"2"}),
            json!({"name":"e","age":"9007199254740992"}),
            json!({"name":"f","age":"1a"}),
            json!({"name":"g","age":1.5}),
        ]);
        let ascending = json!({"sort":{"field":"age"}});
        assert_eq!(select(&data, ascending).unwrap(), vec![6, 3, 0, 4, 2, 5, 1]);
        let descending = json!({"sort":{"field":"age","descending":true}});
        assert_eq!(
            select(&data, descending).unwrap(),
            vec![5, 2, 4, 0, 3, 6, 1]
        );
        let names = json!({"sort":{"field":"name"}});
        assert_eq!(select(&data, names).unwrap(), vec![1, 0, 2, 3, 4, 5, 6]);
    }

    #[test]
    fn rejects_unknown_columns_and_oversized_queries() {
        let data = rows(&[json!({"name":"a"})]);
        assert!(select(&data, json!({"sort":{"field":"missing"}})).is_err());
        let unknown = json!({"conditions":[{"field":"missing","operator":"null"}]});
        assert!(select(&data, unknown).is_err());
        let many: Vec<_> = (0..11)
            .map(|_| json!({"field":"name","operator":"null"}))
            .collect();
        assert!(select(&data, json!({ "conditions": many })).is_err());
        assert!(select(&data, json!({"search":"x".repeat(1001)})).is_err());
        assert!(serde_json::from_value::<RowQuery>(json!({"typo":1})).is_err());
    }
}
