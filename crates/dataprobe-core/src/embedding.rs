//! Embedding spaces for the viewer. One table's vectors are read into memory, scaled to unit length and
//! placed on their first three principal components. Nothing here is written anywhere: a space lives in
//! its session as an Arrow batch and is dropped with it (docs/embedding-viewer.md).
use crate::model::*;
use anyhow::{anyhow, ensure, Context, Result};
use arrow::{
    array::{
        Array, ArrayRef, AsArray, BooleanArray, FixedSizeListArray, Float32Array, RecordBatch,
        StringArray, UInt64Array,
    },
    compute::{cast, concat_batches, filter_record_batch},
    datatypes::{DataType, Field as ArrowField, Float32Type, Schema, UInt64Type},
};
use lance::dataset::{Dataset, ProjectionRequest};
use nalgebra::DMatrix;
use rayon::prelude::*;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

/// shortcut: beyond this many points the viewer draws an even stride of the loaded rows; switch the
/// renderer to a WebGL scatter when hundreds of thousands must be seen at once.
pub const DRAW_MAX: usize = 25_000;
pub const MAX_K: usize = 100;
/// The legend lists this many of the commonest values; every value is still coloured.
pub const LEGEND_MAX: usize = 12;
/// A table must fit at least this many rows (or all of its rows) in the budget to be viewed.
const MIN_ROWS: usize = 1_000;
const CHUNK: usize = 4_096;
pub const MIN_DIMENSION: i32 = 8;

/// The dimension of an embedding column: a fixed-size list of at least `MIN_DIMENSION` floats.
/// Shorter float lists are usually coordinates (a location, a colour), not embeddings.
pub fn dimension(data_type: &DataType) -> Option<usize> {
    match data_type {
        DataType::FixedSizeList(child, size)
            if *size >= MIN_DIMENSION && child.data_type().is_floating() =>
        {
            Some(*size as usize)
        }
        _ => None,
    }
}

struct Groups {
    column: String,
    values: Vec<String>,
    counts: Vec<usize>,
    /// Each loaded row's value as its rank among the values, commonest first.
    ranks: Vec<u32>,
}

/// One table's vectors held for viewing.
pub struct Space {
    pub table: String,
    pub column: String,
    path: String,
    version: u64,
    /// Present when the table is a mapped node table: (source ID, label) for entity IDs.
    entity: Option<(String, String)>,
    /// `row` (offset in the table), `key` (mapped node tables only), `name`, `x`, `y`, `z`, `norm`,
    /// and `vector` (scaled to unit length, so cosine similarity is a dot product).
    batch: RecordBatch,
    dimension: usize,
    stored: String,
    explained: [f64; 3],
    total: usize,
    skipped: usize,
    sampled: bool,
    budget_mib: usize,
    colourable: Vec<String>,
    default_colour: Option<String>,
    drawn: Vec<usize>,
    groups: Mutex<Option<Groups>>,
}

/// Reads, samples and projects one embedding column of a source table.
pub async fn open(source: &Source, table: &str, column: &str, budget_mib: usize) -> Result<Space> {
    let info = source
        .tables
        .iter()
        .find(|t| t.name == table)
        .context("Table is not in this source")?;
    let dataset =
        lance_csr::open_lance_dataset(&info.path, Some(info.version), &Default::default()).await?;
    let schema: Schema = dataset.schema().into();
    let field = schema
        .field_with_name(column)
        .map_err(|_| anyhow!("{table} has no column {column}"))?;
    let dimension = dimension(field.data_type()).with_context(|| {
        format!("{table}.{column} is not an embedding column: it must be a fixed-size list of at least {MIN_DIMENSION} floats, not {}", field.data_type())
    })?;
    let DataType::FixedSizeList(child, _) = field.data_type() else {
        unreachable!()
    };
    let stored = child.data_type().to_string();
    let node = source
        .mapping
        .as_ref()
        .and_then(|m| m.nodes.iter().find(|n| n.table == table));
    let text = |f: &&Arc<ArrowField>| {
        matches!(
            f.data_type(),
            DataType::Utf8 | DataType::LargeUtf8 | DataType::Utf8View
        )
    };
    let name = node
        .and_then(|n| n.display.clone())
        .or_else(|| schema.fields().iter().find(text).map(|f| f.name().clone()));
    let key = node.map(|n| n.key.clone());
    let colourable: Vec<String> = info
        .fields
        .iter()
        .filter(|f| f.children.is_empty() && f.data_type != "Null" && f.name != column)
        .map(|f| f.name.clone())
        .collect();
    let default_colour = schema
        .fields()
        .iter()
        .filter(text)
        .map(|f| f.name().clone())
        .find(|f| Some(f) != name.as_ref() && Some(f) != key.as_ref());

    let total = dataset.count_rows(None).await?;
    let rows_max = budget_mib * 1024 * 1024 / (4 * dimension);
    ensure!(
        rows_max >= total.min(MIN_ROWS),
        "{dimension}-dimension vectors are too wide: only {rows_max} rows fit in {budget_mib} MiB. Raise Embedding memory in Settings."
    );
    let wanted = total.min(rows_max);
    let offsets = spread(wanted, total);
    let mut vectors: Vec<f32> = vec![];
    vectors.try_reserve_exact(wanted * dimension).map_err(|_| {
        anyhow!("Not enough memory for {wanted} vectors of {dimension} dimensions; lower Embedding memory in Settings")
    })?;
    let mut columns = vec![column.to_string()];
    columns.extend(key.iter().chain(&name).cloned());
    columns.dedup();
    let mut parts = vec![];
    for chunk in offsets.chunks(CHUNK) {
        let batch = dataset
            .take(
                chunk,
                ProjectionRequest::from_columns(&columns, dataset.schema()),
            )
            .await?;
        let list = batch.column_by_name(column).unwrap().as_fixed_size_list();
        let values = cast(list.values(), &DataType::Float32)?;
        let values = values.as_primitive::<Float32Type>();
        let mut keep = Vec::with_capacity(batch.num_rows());
        for i in 0..batch.num_rows() {
            let start = list.value_offset(i) as usize;
            let row = &values.values()[start..start + dimension];
            let ok = list.is_valid(i)
                && values.slice(start, dimension).null_count() == 0
                && row.iter().all(|v| v.is_finite());
            if ok {
                vectors.extend_from_slice(row);
            }
            keep.push(ok);
        }
        let names: ArrayRef = match &name {
            Some(n) => cast(batch.column_by_name(n).unwrap(), &DataType::Utf8)?,
            None => Arc::new(StringArray::from_iter_values(
                chunk.iter().map(|r| format!("Row {r}")),
            )),
        };
        let mut part: Vec<(&str, ArrayRef)> =
            vec![("row", Arc::new(UInt64Array::from(chunk.to_vec())))];
        if let Some(k) = &key {
            part.push(("key", batch.column_by_name(k).unwrap().clone()));
        }
        part.push(("name", names));
        parts.push(filter_record_batch(
            &RecordBatch::try_from_iter(part)?,
            &BooleanArray::from(keep),
        )?);
    }
    let loaded = vectors.len() / dimension;
    ensure!(
        loaded >= 2,
        "{table}.{column} has fewer than two vectors without nulls to place"
    );
    let norms: Vec<f32> = vectors
        .par_chunks_mut(dimension)
        .map(|row| {
            let norm = dot(row, row).sqrt();
            if norm > 0.0 {
                row.iter_mut().for_each(|v| *v /= norm);
            }
            norm
        })
        .collect();
    let (coords, explained) = project(&vectors, dimension);
    let base = concat_batches(&parts[0].schema(), &parts)?;
    let mut columns: Vec<(String, ArrayRef)> = base
        .schema()
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .zip(base.columns().iter().cloned())
        .collect();
    for (axis, name) in ["x", "y", "z"].iter().enumerate() {
        columns.push((
            name.to_string(),
            Arc::new(Float32Array::from_iter_values(
                coords.iter().map(|c| c[axis]),
            )),
        ));
    }
    columns.push(("norm".into(), Arc::new(Float32Array::from(norms))));
    columns.push((
        "vector".into(),
        Arc::new(FixedSizeListArray::try_new(
            Arc::new(ArrowField::new("item", DataType::Float32, false)),
            dimension as i32,
            Arc::new(Float32Array::from(vectors)),
            None,
        )?),
    ));
    Ok(Space {
        table: table.into(),
        column: column.into(),
        path: info.path.clone(),
        version: info.version,
        entity: node.map(|n| (source.source_id.clone(), n.label.clone())),
        batch: RecordBatch::try_from_iter(columns)?,
        dimension,
        stored,
        explained,
        total,
        skipped: wanted - loaded,
        sampled: wanted < total,
        budget_mib,
        colourable,
        default_colour,
        drawn: spread(loaded.min(DRAW_MAX), loaded)
            .into_iter()
            .map(|i| i as usize)
            .collect(),
        groups: Mutex::new(None),
    })
}

/// `count` evenly spaced offsets in `0..total`, first included.
fn spread(count: usize, total: usize) -> Vec<u64> {
    (0..count)
        .map(|i| (i as u128 * total as u128 / count as u128) as u64)
        .collect()
}

impl Space {
    fn floats(&self, name: &str) -> &[f32] {
        self.batch
            .column_by_name(name)
            .unwrap()
            .as_primitive::<Float32Type>()
            .values()
    }

    fn unit(&self) -> &[f32] {
        self.batch
            .column_by_name("vector")
            .unwrap()
            .as_fixed_size_list()
            .values()
            .as_primitive::<Float32Type>()
            .values()
    }

    fn len(&self) -> usize {
        self.batch.num_rows()
    }

    fn name(&self, i: usize) -> &str {
        self.batch
            .column_by_name("name")
            .unwrap()
            .as_string::<i32>()
            .value(i)
    }

    fn id(&self, i: usize) -> Option<String> {
        let (source, label) = self.entity.as_ref()?;
        let key = crate::values::value(self.batch.column_by_name("key")?.as_ref(), i);
        Some(entity_id(source, label, &key))
    }

    fn rank(&self, i: usize) -> Option<u32> {
        self.groups.lock().unwrap().as_ref().map(|g| g.ranks[i])
    }

    fn point(&self, i: usize) -> Value {
        let row = self
            .batch
            .column_by_name("row")
            .unwrap()
            .as_primitive::<UInt64Type>()
            .value(i);
        json!({"i": i, "row": row, "name": self.name(i), "id": self.id(i), "rank": self.rank(i),
            "x": self.floats("x")[i], "y": self.floats("y")[i], "z": self.floats("z")[i]})
    }

    /// What the viewer needs to draw: the space's description and its drawn points, columnar.
    pub fn summary(&self) -> Value {
        let (x, y, z) = (self.floats("x"), self.floats("y"), self.floats("z"));
        json!({
            "table": self.table, "column": self.column, "dimension": self.dimension, "stored": self.stored,
            "label": self.entity.as_ref().map(|e| &e.1), "total": self.total, "loaded": self.len(),
            "skipped": self.skipped, "sampled": self.sampled, "budgetMib": self.budget_mib,
            "explained": self.explained, "colourable": self.colourable, "colourBy": self.default_colour,
            "points": {
                "i": self.drawn,
                "name": self.drawn.iter().map(|&i| self.name(i)).collect::<Vec<_>>(),
                "x": self.drawn.iter().map(|&i| x[i]).collect::<Vec<_>>(),
                "y": self.drawn.iter().map(|&i| y[i]).collect::<Vec<_>>(),
                "z": self.drawn.iter().map(|&i| z[i]).collect::<Vec<_>>(),
            },
        })
    }

    /// One loaded row: its vector's description and its `k` nearest loaded rows by cosine similarity.
    pub fn nearest(&self, at: usize, k: usize) -> Result<Value> {
        ensure!(at < self.len(), "No such row in this embedding view");
        let d = self.dimension;
        let norm = self.floats("norm")[at];
        let vector = &self.unit()[at * d..(at + 1) * d];
        Ok(json!({
            "point": self.point(at),
            "vector": {
                "dimension": d, "stored": self.stored, "norm": norm,
                "positive": vector.iter().filter(|v| **v > 0.0).count() as f64 / d as f64,
                "first": vector.iter().take(16).map(|v| v * norm).collect::<Vec<_>>(),
            },
            "nearest": top_k(self.unit(), d, at, k).into_iter()
                .map(|(i, similarity)| { let mut p = self.point(i); p["similarity"] = json!(similarity); p })
                .collect::<Vec<_>>(),
        }))
    }

    /// Colours by one column: each drawn point's rank among its values (commonest first), and the
    /// commonest `LEGEND_MAX` values for the legend. The column is read once per space.
    pub async fn groups(&self, column: &str) -> Result<Value> {
        ensure!(
            self.colourable.iter().any(|c| c == column),
            "{} has no scalar column {column} to colour by",
            self.table
        );
        let cached = matches!(&*self.groups.lock().unwrap(), Some(g) if g.column == column);
        if !cached {
            let read = self.read_groups(column).await?;
            *self.groups.lock().unwrap() = Some(read);
        }
        let guard = self.groups.lock().unwrap();
        let g = guard.as_ref().unwrap();
        let shown = LEGEND_MAX.min(g.values.len());
        Ok(json!({
            "column": column,
            "values": &g.values[..shown],
            "counts": &g.counts[..shown],
            "distinct": g.values.len(),
            "ranks": self.drawn.iter().map(|&i| g.ranks[i]).collect::<Vec<_>>(),
        }))
    }

    async fn read_groups(&self, column: &str) -> Result<Groups> {
        let dataset: Dataset =
            lance_csr::open_lance_dataset(&self.path, Some(self.version), &Default::default())
                .await?;
        let rows = self
            .batch
            .column_by_name("row")
            .unwrap()
            .as_primitive::<UInt64Type>()
            .values();
        let mut values: Vec<Option<String>> = Vec::with_capacity(rows.len());
        for chunk in rows.chunks(CHUNK) {
            let batch = dataset
                .take(
                    chunk,
                    ProjectionRequest::from_columns([column], dataset.schema()),
                )
                .await?;
            let text = cast(batch.column(0), &DataType::Utf8)?;
            let text = text.as_string::<i32>();
            values.extend(
                (0..text.len()).map(|i| text.is_valid(i).then(|| text.value(i).to_string())),
            );
        }
        let mut counts: HashMap<String, usize> = HashMap::new();
        let values: Vec<String> = values
            .into_iter()
            .map(|v| v.unwrap_or_else(|| "(empty)".into()))
            .collect();
        for v in &values {
            *counts.entry(v.clone()).or_default() += 1;
        }
        let mut order: Vec<(String, usize)> = counts.into_iter().collect();
        order.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let rank: HashMap<&str, u32> = order
            .iter()
            .enumerate()
            .map(|(r, (v, _))| (v.as_str(), r as u32))
            .collect();
        let ranks = values.iter().map(|v| rank[v.as_str()]).collect();
        let (values, counts) = order.into_iter().unzip();
        Ok(Groups {
            column: column.into(),
            values,
            counts,
            ranks,
        })
    }
}

/// The `k` rows of `unit` (row-major, `d` per row) most similar to row `at`, most similar first.
fn top_k(unit: &[f32], d: usize, at: usize, k: usize) -> Vec<(usize, f32)> {
    let query = &unit[at * d..(at + 1) * d];
    let mut scored: Vec<(usize, f32)> = unit
        .par_chunks(d)
        .enumerate()
        .filter(|(i, _)| *i != at)
        .map(|(i, row)| (i, dot(row, query)))
        .collect();
    let k = k.clamp(1, MAX_K).min(scored.len());
    let order = |a: &(usize, f32), b: &(usize, f32)| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0));
    if k < scored.len() {
        scored.select_nth_unstable_by(k - 1, order);
        scored.truncate(k);
    }
    scored.sort_by(order);
    scored
}

/// Eight lanes so the compiler can vectorise the sum.
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut lanes = [0f32; 8];
    let ((x, x_tail), (y, y_tail)) = (a.as_chunks::<8>(), b.as_chunks::<8>());
    let tail: f32 = x_tail.iter().zip(y_tail).map(|(p, q)| p * q).sum();
    for (p, q) in x.iter().zip(y) {
        for l in 0..8 {
            lanes[l] += p[l] * q[l];
        }
    }
    lanes.iter().sum::<f32>() + tail
}

/// The rows' scores on their first three principal components and the share of variance each explains.
/// Flow's randomized SVD (hdc-platform `src/flow/embeddings.py`): a seeded sketch, three power
/// iterations, then the eigenvectors of a small Gram matrix. The vectors are centred implicitly, so no
/// matrix larger than n × 13 or d × 13 is made besides the vectors themselves.
fn project(x: &[f32], d: usize) -> (Vec<[f32; 3]>, [f64; 3]) {
    let n = x.len() / d;
    let width = 13.min(n).min(d);
    let mean: Vec<f64> = x
        .par_chunks(d)
        .with_min_len(256)
        .fold(
            || vec![0f64; d],
            |mut sum, row| {
                sum.iter_mut().zip(row).for_each(|(s, v)| *s += *v as f64);
                sum
            },
        )
        .reduce(|| vec![0f64; d], add)
        .into_iter()
        .map(|s| s / n as f64)
        .collect();
    let total = x.par_chunks(d).map(|r| dot(r, r) as f64).sum::<f64>()
        - n as f64 * mean.iter().map(|m| m * m).sum::<f64>();
    let mut seed = 0x9E37_79B9_7F4A_7C15u64;
    let omega = DMatrix::from_fn(d, width, |_, _| gaussian(&mut seed));
    let mut y = times(x, d, &mean, &omega);
    for _ in 0..3 {
        let q = y.qr().q();
        y = times(x, d, &mean, &transposed_times(x, d, &mean, &q));
    }
    let q = y.qr().q();
    let z = transposed_times(x, d, &mean, &q);
    let eigen = (z.transpose() * &z).symmetric_eigen();
    let mut order: Vec<usize> = (0..eigen.eigenvalues.len()).collect();
    order.sort_by(|&a, &b| eigen.eigenvalues[b].total_cmp(&eigen.eigenvalues[a]));
    let mut coords = vec![[0f32; 3]; n];
    let mut explained = [0f64; 3];
    for (c, &j) in order.iter().take(3).enumerate() {
        let value = eigen.eigenvalues[j].max(0.0);
        explained[c] = if total > 0.0 { value / total } else { 0.0 };
        let mut scores = &q * eigen.eigenvectors.column(j) * value.sqrt();
        if scores.max().abs() < scores.min().abs() {
            scores = -scores;
        }
        coords
            .iter_mut()
            .zip(scores.iter())
            .for_each(|(p, s)| p[c] = *s as f32);
    }
    (coords, explained)
}

fn add(mut a: Vec<f64>, b: Vec<f64>) -> Vec<f64> {
    a.iter_mut().zip(b).for_each(|(p, q)| *p += q);
    a
}

/// (X − mean) · m, for m of d × w: n × w.
fn times(x: &[f32], d: usize, mean: &[f64], m: &DMatrix<f64>) -> DMatrix<f64> {
    let w = m.ncols();
    let columns: Vec<f32> = (0..w)
        .flat_map(|j| m.column(j).iter().map(|v| *v as f32).collect::<Vec<_>>())
        .collect();
    let shift: Vec<f64> = (0..w)
        .map(|j| m.column(j).iter().zip(mean).map(|(a, b)| a * b).sum())
        .collect();
    let rows: Vec<f64> = x
        .par_chunks(d)
        .flat_map_iter(|row| {
            (0..w)
                .map(|j| dot(row, &columns[j * d..(j + 1) * d]) as f64 - shift[j])
                .collect::<Vec<_>>()
        })
        .collect();
    DMatrix::from_row_slice(x.len() / d, w, &rows)
}

/// (X − mean)ᵀ · q, for q of n × w: d × w.
fn transposed_times(x: &[f32], d: usize, mean: &[f64], q: &DMatrix<f64>) -> DMatrix<f64> {
    let w = q.ncols();
    let rows: Vec<f64> = q.transpose().as_slice().to_vec(); // row-major n × w
    let sum = x
        .par_chunks(d)
        .zip(rows.par_chunks(w))
        .with_min_len(256)
        .fold(
            || vec![0f64; d * w],
            |mut acc, (row, weights)| {
                for (j, &s) in weights.iter().enumerate() {
                    acc[j * d..(j + 1) * d]
                        .iter_mut()
                        .zip(row)
                        .for_each(|(a, v)| *a += *v as f64 * s);
                }
                acc
            },
        )
        .reduce(|| vec![0f64; d * w], add);
    let weight: Vec<f64> = (0..w).map(|j| q.column(j).sum()).collect();
    DMatrix::from_fn(d, w, |t, j| sum[j * d + t] - mean[t] * weight[j])
}

/// A standard normal value from a SplitMix64 stream: the same sketch on every run.
fn gaussian(state: &mut u64) -> f64 {
    let mut next = || {
        *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = *state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    };
    let (u, v) = (next().max(f64::MIN_POSITIVE), next());
    (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_fixed_size_float_lists_only() {
        let list =
            |t: DataType, n| DataType::FixedSizeList(Arc::new(ArrowField::new("item", t, true)), n);
        assert_eq!(dimension(&list(DataType::Float32, 768)), Some(768));
        assert_eq!(dimension(&list(DataType::Float16, 8)), Some(8));
        assert_eq!(dimension(&list(DataType::Int32, 768)), None);
        assert_eq!(dimension(&list(DataType::Float64, 2)), None, "a location");
        assert_eq!(
            dimension(&DataType::List(Arc::new(ArrowField::new(
                "item",
                DataType::Float32,
                true
            )))),
            None
        );
    }

    #[test]
    fn projection_recovers_known_components_in_order() {
        // Rows spread 3 along axis 0, 1 along axis 1 and 0.1 along axis 2 of a 6-dimension space, offset
        // from the origin so centring matters.
        let (n, d) = (400, 6);
        let mut x = vec![0f32; n * d];
        let mut state = 7u64;
        let mut first = vec![];
        for i in 0..n {
            let (a, b, c) = (
                gaussian(&mut state),
                gaussian(&mut state),
                gaussian(&mut state),
            );
            first.push(a);
            let row = &mut x[i * d..(i + 1) * d];
            row.copy_from_slice(&[
                5.0 + 3.0 * a as f32,
                1.0 * b as f32,
                0.1 * c as f32,
                2.0,
                2.0,
                2.0,
            ]);
        }
        let (coords, explained) = project(&x, d);
        assert!(
            explained[0] > 0.85 && explained[1] > 0.05 && explained[2] < 0.01,
            "{explained:?}"
        );
        assert!(
            (explained.iter().sum::<f64>() - 1.0).abs() < 1e-3,
            "{explained:?}"
        );
        let along: Vec<f64> = coords.iter().map(|c| c[0] as f64).collect();
        let correlation = first.iter().zip(&along).map(|(a, b)| a * b).sum::<f64>()
            / (first.iter().map(|a| a * a).sum::<f64>() * along.iter().map(|b| b * b).sum::<f64>())
                .sqrt();
        assert!(correlation.abs() > 0.99, "{correlation}");
        assert_eq!(project(&x, d).0, coords, "deterministic");
    }

    #[test]
    fn nearest_ranks_by_cosine_and_skips_itself() {
        let unit = [1.0, 0.0, 0.0, 1.0, 0.6, 0.8, 0.8, 0.6, -1.0, 0.0];
        assert_eq!(
            top_k(&unit, 2, 0, 2)
                .iter()
                .map(|(i, _)| *i)
                .collect::<Vec<_>>(),
            vec![3, 2]
        );
        let all = top_k(&unit, 2, 0, 100);
        assert_eq!(all.len(), 4);
        assert_eq!(all[3], (4, -1.0));
    }

    #[test]
    fn spread_covers_the_whole_table() {
        assert_eq!(spread(4, 10), vec![0, 2, 5, 7]);
        assert_eq!(spread(3, 3), vec![0, 1, 2]);
    }
}
