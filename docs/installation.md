# Desktop installation and GitHub builds

Installable desktop builds are produced by **Desktop Installers** in this repository's
GitHub Actions. The [latest build record](../README.md#desktop-installers) links to
its per-platform downloads. Releases are independent of HDC Ingest; the other
repository is not needed to build or install Graph Explorer.

## Download and install

| System | Download | Installation |
|---|---|---|
| macOS 11+ Apple Silicon | `aarch64-apple-darwin.dmg` | Open the DMG and drag HDC Graph Explorer into Applications. |
| macOS 11+ Intel | `x86_64-apple-darwin.dmg` | Open the DMG and drag HDC Graph Explorer into Applications. |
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

Graph Explorer needs no Docker, Python, Rust, Node, ETL application or sibling
checkout at runtime. Select an existing local Lance source or create the included
synthetic demo. ETL discovery/linking remains optional. The Windows installer can
download Microsoft's WebView2 runtime if missing; Linux needs the distribution's
GTK/WebKit runtime libraries.

## Workspace and updates

Graph Explorer stores settings, projects and its demo outside the application:

- macOS/Linux: `~/.config/hdc-graph-explorer/` (existing behavior).
- Windows: `%LOCALAPPDATA%\HDC Labs\Graph Explorer\`. An existing
  `%USERPROFILE%\.config\hdc-graph-explorer\` workspace takes precedence to preserve it.
- `GRAPH_EXPLORER_CONFIG` explicitly overrides this directory in either host.

Updates replace the installed application and preserve its workspace settings,
projects and ETL links. The local Lance sources remain at their selected locations.
Keep only one running copy of the app during an update. A Desktop alias must point at the installed app;
a development shortcut into a checkout's `target/debug` is not a release install.

## Build and publication policy

The pipeline uses native matrices, locked dependencies, artifact inspection,
checksums and validation before publication. It builds four native
Rust targets: Apple Silicon, Intel Mac, Windows x64 and Linux x64. Linux produces
both AppImage and DEB. Native binaries have a `--self-test` mode; CI checks the real
bundle/installed package without writing to an existing user workspace.
Compilation and packaging are separate. Packaging retries once only for the known
macOS `hdiutil` Resource busy eject race; validation failures still block publication.
A clean Explorer release compiles Lance/DataFusion; CI allows up to three hours
per native target and reuses dependency caches for later builds.

- Pull requests compile and self-test the desktop executable without distributing installers.
- Main/installer-feature pushes and manual `mode=dry_run` produce verified internal
  installer artifacts without publishing a release.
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

## Local interaction build — 2026-11-01

The Apple Silicon macOS debug bundle was rebuilt on
`codex/graph-interaction-tools`. It includes circular node actions, rectangle
selection, editor shortcuts, scoped query forms, loaded-record grouping,
label/subtitle templates, runtime virtual properties and named graph styles.
The built-in HDC Labs warm/neutral palette is the default for new node types. **Explore demo** opens
the updated people/vehicle dataset, with seeded group, virtual definition and
saved queries. See the [demo walkthrough](../examples/interaction-demo/README.md).

The actual Desktop symlink resolves to this checkout's bundle:
`target/debug/bundle/macos/HDC Graph Explorer.app`. The old process was quit and
the new bundle opened through that shortcut. A follow-up local rebuild fixes
expanded-group dragging: members remain contained after release and when manual
pins are cleared. Repeated dragging and pin release were checked in that actual
bundle; all 44 frontend tests and the packaged self-test pass. Native rendering and radial actions
were inspected in the app; its executable passes the real packaged `--self-test`.
The saved-query editor now exposes parameter instructions through an info icon
beside the dialog title. Its help popup supports click/keyboard opening and
closes before the editor on Escape. The interaction demo includes normal bound text predicates, exact JSON IDs/maps,
nullable values, booleans and pagination. See the parameter qualification record
for the engine revision used by the local bundle.

On November 1, the local parameter build was qualified with the unchanged
TestQuery and a fresh eight-query interaction demo. It supports ordinary bound
text predicates, JSON lists/maps with exact Int64 values, nullable fields,
booleans and pagination. The Desktop shortcut was reopened and native runs
returned the expected results. The [qualification record](evidence/query-parameter-qualification.json)
lists the tests and platform boundaries.

This local bundle uses unpublished engine changes in
`.runtime/lance-csr-parameters` (branch `codex/cypher-parameter-predicates`, based
on the existing pinned revision). The temporary Cargo configuration
`.runtime/parameter-engine-cargo.toml` explicitly patches the engine during
local qualification; it is not a portable dependency change. Publishing that
engine revision and updating Explorer's Git pin requires separate approval.
Until then, ordinary `just start`/Cargo builds use the earlier engine and do
not reproduce the parameter fix. To rebuild this qualified local source tree:

```sh
npm run build
cargo --config .runtime/parameter-engine-cargo.toml build -p graph-explorer-desktop --features custom-protocol
npm run desktop:bundle -- --debug --bundles app
```

Keep the same engine worktree and temporary Cargo configuration when using these
commands. The installed bundle itself has no runtime dependency on that worktree.

The local bundle also includes the user's preserved navigation changes, which
remain outside the interaction commits.

The desktop build qualification above was local. The application source is now
being committed and backed up to its feature branch at the operator's request;
this does not publish installers, change signing, create a PR or start a remote
build. The engine publication/pin boundary described above remains explicit. The prior
[GitHub installer attempt](https://github.com/hyperdimensionalcomputingai/tauri-graph-ui/actions/runs/41249163370)
failed before build steps because of GitHub billing/spending restrictions. It is
historical, not a qualification result for this revision. Physical Windows,
Linux and Intel macOS interaction remain unqualified. Existing successful-build
documentation automation is unchanged.
