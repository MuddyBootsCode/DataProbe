# Agent guidelines

## Rust builds use mbx

Build and test all Rust code in this repository through [mbx](https://mr-boxington.jdx.dev/), the shared Cargo build cache:

- Install once: `mise use --global --tool-option mr_boxington=true rust mr-boxington` (or `cargo install mbx --locked && mbx setup`), then check with `mbx doctor`.
- Use `mbx build`, or plain `cargo build` / `cargo test` once `mbx setup` has installed the Cargo shim.
- On macOS without APFS cloning, mbx hard-links read-only outputs; do not mix mbx and non-mbx Cargo runs in the same `target/`.

## Documentation site (Zensical)

User-facing beginner docs live in `docs/` and are configured in `zensical.toml` (tooling pinned in `docs/pyproject.toml` and `docs/uv.lock`):

- Update the docs (and refresh screenshots under `docs/assets/screenshots/` when visible flows change) only when adding a **major new UI feature or view** (such as a new workspace tab, layout, or core workflow). Do not document every small incremental tweak or option added to an existing feature.
- List any non-site design notes or helper files added under `docs/` in `exclude_docs` in `zensical.toml`.
- Verify changes locally with `uv run --project docs --locked zensical build --strict` (preview with `uv run --project docs --locked zensical serve`).
