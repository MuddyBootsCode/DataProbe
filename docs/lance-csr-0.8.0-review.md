# Probe alignment with lance-csr 0.8.0

Review date: November 4, 2026. Status: supported API migration implemented; strict metadata encapsulation and fixture writes require upstream APIs.

## Release history reviewed

Reviewed `v0.7.1..v0.8.0` against the tagged upstream source, not a sibling checkout override:

- [`caa8c2d` / #124](https://github.com/hyperdimensionalcomputingai/lance-csr/commit/caa8c2d1bbaa91a01b963a5b46f4d679c3c8b0c9): folds `lance-csr-catalog` into `lance-csr`; adds `GraphMapping`, `GraphSnapshot`, `PinnedTable` and the public `open_lance_dataset`; namespace reads now accept any `LanceNamespace` and honor its returned version and storage options.
- [`c8c7adc` / #125](https://github.com/hyperdimensionalcomputingai/lance-csr/commit/c8c7adc9b365c289222af1e4a502adbaf726b55f): release bump to 0.8.0.

Both apps previously resolved 0.7.1. Both now pin `=0.8.0`, with registry checksums in `Cargo.lock`; `lance-csr-catalog` is removed from both resolved graphs. Lance stays at 13.0.0, Arrow at 58 and DataFusion at 54. No local engine patch is required.

## Meaning of the data-access requirement

The migration targets managed Lance datasets. Connectors must still read CSV, JSON, XML, Parquet, SQL databases, HTTP and S3 inputs; Bind still uses Parquet/Arrow staging and PostgreSQL workflow/catalog state. Probe still saves local projects, settings and explicit exports. Those interfaces are separate from managed Lance storage.

**The strict requirement that lance-csr own every dataset read and write is not fully achievable with unmodified 0.8.0.** Its `CypherEngine` and `SqlEngine` query APIs are read-only; `SqlEngine::execute` explicitly rejects DDL/DML. `open_lance_dataset` exposes a Lance `Dataset` handle, not a replacement metadata/transaction interface. There is no public create/append/overwrite dataset writer. Moving direct Lance calls behind an app-local wrapper would only hide this gap.

## Shared upstream gaps

1. **Dataset writes:** a public writer accepting a streaming Arrow reader, create/append/overwrite modes, file-sizing options and transaction properties is needed. Bind must preserve `hdc.operation_id`, artifact hashes, write fencing, retries, fsync, atomic generation rename and catalog publication ordering. Probe demo generation needs create semantics that preserve existing directories. Do not replace these safeguards with a query API that rejects writes.
2. **Read-only persisted CSR loading:** `persist_csr` still controls both reading and writing `_lance_csr` files. Probe keeps it false, so Bind-prebuilt CSR files are available to persistence-enabled engine clients but are not consumed by Probe. Loading must be separated from writing upstream before enabling it in Probe. Bind's former claim and test name implying Probe loaded these files were stale.
3. **Opaque metadata/transaction interface:** counts, Arrow schemas and versions still come from Lance handles returned by `open_lance_dataset`. Bind also reads transaction properties for recovery. A strict interface that exposes no Lance handles needs upstream APIs for these operations.
4. **Streaming SQL embedding:** Bind deliberately retains its existing bounded/spilling DataFusion pipeline over the table provider supplied by `EngineSource`. Replacing that pipeline with `SqlEngine::execute` would collect whole results. An engine-owned streaming SQL/DataFrame interface is needed if even downstream SQL execution must be exclusively through lance-csr.
5. **Python examples:** the 0.8.0 Python engine takes pylance dataset objects (or Arrow inputs). Generated snippets therefore still use `lance.dataset(..., version=...)`. This is the supported Python input API; a lance-csr-only Python opener/writer would need upstream work.

No upstream repository, user dataset, running service or installed application was changed by this migration.

## Probe findings and changes

| Path | Finding before this change | Result |
| --- | --- | --- |
| `crates/explorer-core/Cargo.toml`, `Cargo.lock` | Semver dependency on 0.7.1 | Exact registry pin at 0.8.0; removed catalog crate |
| `model.rs`, `source::validate_mapping` | App-owned mapping structs and duplicated structural checks | Re-export shared mapping types; use `GraphMapping::validate`, retaining metadata field/endpoint checks |
| `source::open_with_workspace` | Direct dataset discovery opens | Public `open_lance_dataset`; live row counts still respect deletions |
| `inspection::inspect`, `etl::open_linked` | Direct opens followed by version checkout | Public `open_lance_dataset` with version supplied before opening; source containment checks remain |
| `query::engine` | Manual `GraphConfig`/source construction | `GraphSnapshot::open` uses physical schemas and pinned versions; Cypher remains on `CypherEngine` |
| `query::seed_ids` | Direct Lance scanner for browsing seed IDs | Bounded, projected `SqlEngine` query with a pinned source and one target partition; SQL identifiers are escaped |
| `fixture::write` | Direct `Dataset::write` for bundled/demo data | Remaining upstream writer gap, explicitly marked in code; ordinary source browsing does not call this writer |
| README, query comments | Old 0.7.1 wording | Current dependency and accurate read-only CSR limitation |

Direct Lance imports in production code are now limited to demo creation. Tests still use Lance deliberately to create fixtures and simulate external dataset changes; these are validation setup rather than production read paths. Metadata operations use handles returned by the upstream opener, so this does not claim an opaque, Lance-free metadata API exists.

Added a real-Lance regression covering a key containing a quote, bounded seed offset/limit, readiness and graph-query reads after the latest dataset was overwritten, and rejection of unavailable pinned versions. Existing integration tests cover linked publications, deleted-row counts, source containment, query parameters, graph limits and unchanged source index files.

## Validation

Passed on Rust 1.95.0 through the configured mbx Cargo shim (matching Probe CI):

- `cargo +1.95.0 test --locked -p explorer-core -p explorer-server`: 12 unit tests and 16 integration tests passed.
- `npm test`: 61 tests passed.
- `npm run build`: TypeScript and Vite production build passed (bundle-size warning).
- `cargo +1.95.0 fmt --all --check` and `git diff --check`: passed.

Native installers, live Bind services, AWS/S3 and large-data performance were not exercised here. Prepared for pull-request review; no merge or deployment was performed.

## Canonical names and focused cleanup

Product names in current documentation, application labels and error messages are
Bind and Probe. React entry components use those names. Obsolete product prose and
misleading stored-CSR comments were removed. Existing installation paths, package
and binary identifiers, keychain services, environment aliases, wire contracts and
historical build evidence remain exact to preserve compatibility and provenance;
see [compatibility identifiers](installation.md#compatibility-identifiers).

No new dependency or application-local storage wrapper was added. Shared upstream
snapshot/mapping APIs replace duplicated setup and validation. Dataset writers
remain explicit at the existing publication/fixture boundaries until the upstream
API supports them.
