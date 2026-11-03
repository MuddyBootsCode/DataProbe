# Agent guidelines

## Rust builds use mbx

Build and test all Rust code in this repository through [mbx](https://mr-boxington.jdx.dev/), the shared Cargo build cache:

- Install once: `mise use --global --tool-option mr_boxington=true rust mr-boxington` (or `cargo install mbx --locked && mbx setup`), then check with `mbx doctor`.
- Use `mbx build`, or plain `cargo build` / `cargo test` once `mbx setup` has installed the Cargo shim.
- On macOS without APFS cloning, mbx hard-links read-only outputs; do not mix mbx and non-mbx Cargo runs in the same `target/`.
