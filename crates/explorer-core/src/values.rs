//! Lossless JSON values and schema metadata for both transports.
use crate::model::Field;
use arrow::{array::*, datatypes::DataType, util::display::array_value_to_string};
use serde_json::{json, Value};
use std::collections::BTreeMap;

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
