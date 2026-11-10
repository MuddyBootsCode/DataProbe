# Desktop installation and GitHub builds

Installable desktop builds are produced by **Desktop Installers** in this repository's
GitHub Actions. The [latest build record](../README.md#desktop-installers) links to
its per-platform downloads. Releases are independent of Bind; the other
repository is not needed to build or install Probe.

## Download and install

| System | Download | Installation |
|---|---|---|
| macOS 11+ Apple Silicon | `aarch64-apple-darwin.dmg` | Open the DMG and drag Probe into Applications. |
| Windows 10/11 x64 | `x86_64-pc-windows-msvc.exe` | Run the NSIS installer for the current user. It installs WebView2 if needed. |
| Linux x64 | `x86_64-unknown-linux-gnu.deb` | On Ubuntu 22.04+ / compatible Debian systems, use `sudo apt install ./<download>.deb`. |
| Linux x64 | `x86_64-unknown-linux-gnu.AppImage` | Mark executable with `chmod +x <download>.AppImage`, then run it. FUSE 2 may be required; `--appimage-extract-and-run` is an alternative. |

Download the ZIP for your target from a successful Actions run and extract it, or
use the matching asset from a versioned GitHub Release. These repositories are
private: HDC Labs repository access is required. Workflow artifacts expire after
30 days; versioned release assets are retained.

**These are internal builds without verified publisher signing.** macOS packages
use ad-hoc signatures and are not notarized. Gatekeeper may block opening; follow
Apple's per-app Privacy & Security approval only if you trust the download. Windows
may show Unknown Publisher/SmartScreen warnings, and organizational policy can block
installation. Follow your administrator's policy. Linux channel rules vary. Do not
disable system-wide security protections to install a build.

Compare the checksum before installation. The commands below check an extracted
Actions ZIP containing that platform’s checksum file and installers:

```sh
# macOS
shasum -a 256 -c SHA256SUMS.txt
# Linux
sha256sum -c SHA256SUMS.txt
```

A GitHub Release checksum file lists all platforms. If you download only your
installer, run `shasum -a 256 <download>` (macOS) or `sha256sum <download>` (Linux)
and compare its value with the matching line, rather than checking absent files.

On Windows, compare `Get-FileHash .\<download>.exe -Algorithm SHA256` with the
matching entry in `SHA256SUMS.txt`. **Checksums detect changed downloads; they do
not establish a verified publisher.**

Probe needs no Docker, Python, Rust, Node, Bind application or sibling
checkout at runtime. Select an existing local Lance source or create the included
synthetic demo. Bind discovery/linking remains optional. The Windows installer can
download Microsoft's WebView2 runtime if missing; Linux needs the distribution's
GTK/WebKit runtime libraries.

## Compatibility identifiers

The application names are **Bind** and **Probe**. Existing storage directories,
bundle and keychain identifiers, Cargo/package paths, environment aliases, wire
formats and repository URLs retain their established identifiers for compatibility.
These are implementation interfaces: changing them without a migration can lose
access to projects, credentials or installation discovery. Use the documented
`BIND_*` and `PROBE_*` settings for new configuration.

## Workspace and updates

Probe stores settings, projects and its demo outside the application:

- macOS/Linux: `~/.config/hdc-graph-explorer/` (existing behavior).
- Windows: `%LOCALAPPDATA%\HDC Labs\Graph Explorer\`. An existing
  `%USERPROFILE%\.config\hdc-graph-explorer\` workspace takes precedence to preserve it.
- `PROBE_CONFIG` explicitly overrides this directory in either host.

Updates replace the installed application and preserve its workspace settings,
projects and Bind links. The local Lance sources remain at their selected locations.
Keep only one running copy of the app during an update. A Desktop alias must point at the installed app;
a development shortcut into a checkout's `target/debug` is not a release install.

## Build and publication policy

The pipeline uses native matrices, locked dependencies, artifact inspection,
checksums and validation before publication. It builds three native
Rust targets: Apple Silicon, Windows x64 and Linux x64. Intel Macs are not
supported. Linux produces
both AppImage and DEB. Native binaries have a `--self-test` mode; CI checks the real
bundle/installed package without writing to an existing user workspace.
Compilation and packaging are separate. Packaging retries once only for the known
macOS `hdiutil` Resource busy eject race; validation failures still block publication.
A clean Probe release compiles Lance/DataFusion; CI allows up to three hours
per native target and reuses dependency caches for later builds.

- Every pull request and push to `main` runs the fast **CI** workflow on Linux:
  formatting, frontend tests and build, release metadata checks and the Rust tests.
- Pull requests that change the desktop app, release scripts, lockfiles or the
  installer workflow also compile and self-test the desktop executable on every
  platform, without distributing installers.
- A nightly run, when `main` changed outside the generated build docs in the last
  day, and manual `mode=dry_run` produce verified internal installer artifacts
  without publishing a release.
- A `vX.Y.Z` tag matching the npm, npm lock, desktop Cargo and Tauri versions builds
  all installers, verifies them, then publishes a clearly labeled internal release.
- Manual `mode=release` must also run on that matching tag. Existing release assets
  are never overwritten. A failed platform prevents publication and the latest-build
  documentation update.

Every successful non-PR build regenerates **README.md**, **docs/installation.md**,
**docs/latest-build.md** and **docs/latest-build.json** on **codex/desktop-build-docs**.
It opens or updates one documentation-only PR against `main`, with source commit,
version, architecture, GitHub run, artifact links and signing status. The branch starts
from `main`; a path allowlist rejects application-code changes. The PR is never
approved or merged automatically. Latest downloads are visible on that branch while
review is pending. Human README text outside the generated build block is preserved.
After a PR closes, its bot branch restarts from current `main`; an explicit lease
prevents overwriting concurrent changes. Source branches are not rewritten.

The collector uses only GitHub's temporary token with `contents: write`,
`actions: read` and `pull-requests: write`. Enable the repository's **Allow GitHub
Actions to create and approve pull requests** setting to permit PR creation; this
workflow never approves reviews. An organization policy can prohibit this setting;
an organization owner must allow it first. With creation disabled, the workflow can
still update an existing PR seeded by an authorized maintainer, but cannot open its
replacement after closure. No publisher credentials or separate PAT are needed.
The repositories maintain their PRs independently; no synchronized release or shared
build package is required.

To release: update `package.json`, both root version entries in `package-lock.json`,
`apps/desktop/src-tauri/Cargo.toml`, its Cargo lock entry and `tauri.conf.json` together;
update affected usage documentation in the same change; run the release checks;
commit, then push a matching tag from the reviewed revision. CI generates the
per-build download documentation. Official publisher signing can be added later;
these workflows never describe ad-hoc signing or checksums as publisher verification.

Release tooling needs Python 3.12+, Node 22+, Rust 1.95 and the Tauri native
build prerequisites; these are separate from installed-app requirements.

Local validation:

```sh
npm ci
npm test
npm run build
python3 scripts/desktop_release.py check
python3 scripts/desktop_release_test.py
# On a matching native host, with Rust 1.95 and Tauri prerequisites:
python3 scripts/desktop_release.py build --target aarch64-apple-darwin --mode dry_run
```

The local release command does not launch Docker or modify the existing Desktop
shortcut. Existing development `just start` and debug bundle commands remain available.

## Local development builds and qualification

Use the ordinary checkout commands to rebuild the macOS development shortcut:

```sh
just start desktop --desktop-icon
```

The engine revision is pinned in `crates/explorer-core/Cargo.toml` and `Cargo.lock`.
The bound-string-predicate fix is included in Git revision
`0917128514971bf36cd4073e731cd8ee0511a79a`; normal builds require no local engine
worktree or temporary Cargo patch. The earlier parameter worktree instructions
were a local qualification procedure, not the supported build path.

The [usage guide](../USAGE.md) describes the current application, including node
actions, selection, grouping, virtual properties and named appearance styles.
The [interaction demo](../examples/interaction-demo/README.md) generates its real
Lance inputs and seeds these features. Graph mappings and presentation settings
remain separate from read-only source schemas; no persistent CSR index is created.

### Recorded validation

These are historical checks on macOS Apple Silicon and Chrome, not fresh
qualification of every subsequent revision. The original machine-readable
records, fixture provenance and screenshots remain under `docs/evidence/` and
[`fixtures/manifest.json`](../fixtures/manifest.json).

- **October 28:** initial UI/core checks grew from six frontend/three Lance
  integration tests to fourteen frontend/four integration tests as property
  presentation and settings were added. Native Cypher returned the demo's 24-node,
  26-edge KNOWS graph; its single 55 ms query is descriptive only. Both hosts
  checked nested/null values, exact `9007199254740993` identity, schema counts,
  appearance persistence, source isolation and unchanged source checksums.
- **Clean-source startup, `f662f76`:** an isolated archive with empty npm/Cargo
  caches, fresh data and a separate workspace compiled the service in 4 minutes
  10 seconds, generated its demo and passed HTTP smoke tests. Repeat startup
  recognized its process; the desktop launcher reached readiness.
- **Historical engine revision `49db9f7`:** 663 Rust and 316 affected Python tests,
  including the stored IC14 fixture, passed with a temporary Rust-1.94-compatible
  validation lock. App checks covered both anonymous relationship returns,
  direction, same-type endpoints and aggregates. Native/browser queries returned
  131 rows and 36 nodes; the named-path graph contained 66 relationships. This
  does not qualify external LDBC datasets or the current engine revision.
- **October 29 projects and Query Builder:** project CRUD/preferences passed
  fifteen frontend/six Lance integration tests; portability/completion/preview
  isolation increased these to twenty-two/eight. Both hosts checked cross-host
  saved settings and native JSON import/export. Visual multi-hop staging passed
  twenty-three/eight tests with 26 preview rows, 28 nodes and 50 relationships.
  Pan/zoom and mixed-direction pattern follow-ups passed twenty-four/eight tests;
  both hosts staged a 50-row preview with 36 nodes and 33 relationships. HTTP smoke,
  strict Clippy and native builds passed. Browser file-picker automation and a
  comparative planner-performance claim were not established.
- **October 31 workbench:** 31 frontend, six core unit and eleven Lance integration
  tests, real HTTP smoke, cross-app readiness/publication guards and the native
  self-test passed. Query tabs and local output definitions survived reopening.
  [Clean-source evidence](evidence/workbench-clean-checkout.json) records the
  exact `bd7b1ae` archive, locked npm installation and build; it excludes the
  workstation's then-uncommitted navigation edits. System PDF output was not
  qualified.
- **November 1 interaction revision, `7dff389`:** 42 frontend, seven core unit and
  thirteen Lance integration tests, HTTP smoke with unchanged source checksums,
  clean-archive npm/build checks and the native self-test passed. See
  [interaction evidence](evidence/graph-interaction-qualification.json).
  Expanded-group drag follow-ups passed 44 frontend tests and native repeated
  drag/pin-release checks; see the [released-group view](evidence/group-drag-after.png).
- **November 1 parameter experiment:** the unchanged TestQuery and eight seeded
  queries exercised bound text, exact JSON IDs/maps, nulls, booleans and pagination.
  [Parameter evidence](evidence/query-parameter-qualification.json) records the
  historical local engine override and platform limits. It is not an instruction
  to restore that override in a normal build.

The [October 31 installer attempt](https://github.com/hyperdimensionalcomputingai/tauri-graph-ui/actions/runs/41249163370)
failed before build steps because of GitHub billing/spending restrictions. That is
historical evidence, not a current account-status check or installer success.
Physical Windows/Linux and Intel macOS interaction, broad capacity, hard memory
quotas and system PDF output remain outside these recorded checks. Publisher
signing follows the unsigned internal-build policy above.
