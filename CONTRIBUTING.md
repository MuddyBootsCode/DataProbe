# Contributing to DataProbe

## Set up your checkout

Follow the [startup prerequisites](README.md#startup-and-validation), then run
`just start` to open the desktop app. Choose **Explore demo** to work with bundled
synthetic data. Use `just start web` only if the browser host is the entry point
you want to test.

## Open a pull request

- Describe the problem and why the proposed change belongs in DataProbe. For a larger
  change, discuss the approach in an issue before implementing it.
- Keep the change focused. For a bug fix, add a regression test where practical and
  describe how you confirmed the fix through the affected entry point.
- For UI changes, include the OS, architecture, and host you tested. Use the bundled
  demo or a minimal synthetic dataset for screenshots and reproduction steps.
- Report what you ran and what you could not verify.

Use `just test` and `just lint` for code changes. For changes to the local browser
service, also run `just smoke`. Follow the [Rust build instructions](AGENTS.md#rust-builds-use-mbx)
when running Rust checks. If you change the docs site, run
`uv run --project docs --locked zensical build --strict`.

Do not include credentials, private file paths, customer data, or unredacted logs
in a contribution. Report security vulnerabilities using [SECURITY.md](SECURITY.md).
