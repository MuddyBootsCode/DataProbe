# Install DataProbe

Download the installer for your computer from the
[latest DataProbe release](https://github.com/hyperdimensionalcomputingai/DataProbe/releases/latest).
Each file name includes the version, so you can tell which build you have, for example
`DataProbe-0.1.0-macos-arm64.dmg`.

| Computer | Download | Install |
| --- | --- | --- |
| Mac with Apple silicon, macOS 11 or later | `DataProbe-<version>-macos-arm64.dmg` | Open the DMG and drag **DataProbe** into **Applications**. Intel Macs are not supported. |
| Windows 10 or 11, x64 | `DataProbe-<version>-windows-x64-setup.exe` | Run the installer. It installs DataProbe for your user account and downloads Microsoft's WebView2 runtime if it is missing. |
| Ubuntu 22.04 or later, or a compatible Debian-based Linux, x64 | `DataProbe-<version>-linux-x64.deb` | Run `sudo apt install ./DataProbe-<version>-linux-x64.deb` in the folder you downloaded it to. |
| Other Linux distributions, x64 | `DataProbe-<version>-linux-x64.AppImage` | Run `chmod +x ./DataProbe-<version>-linux-x64.AppImage`, then open the file. Some distributions need FUSE 2 installed first. |

You don't need Docker, Python, Rust or Node to run DataProbe.

## Open DataProbe the first time

The macOS and Windows installers aren't signed by a verified publisher yet. The first time you open
DataProbe, your system warns you about it. Approve DataProbe once, as below. Don't turn off Gatekeeper or
SmartScreen for your whole system to do this.

<!-- TODO before v0.1.0: replace both procedures with the exact dialog text and button names seen when
installing the v0.1.0-rc.1 downloads from a browser. -->

### macOS

1. Open **DataProbe** from **Applications**. macOS says it can't verify the app. Click **Done**.
2. Open **System Settings** → **Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to
   the message about DataProbe.
3. Confirm with **Open Anyway** and your password. Later launches open normally.

### Windows

1. Run the installer. If Microsoft Defender SmartScreen shows **Windows protected your PC**, click
   **More info**.
2. Check that the app name is the installer you downloaded, then click **Run anyway**.

### Linux

The DEB and AppImage open without an extra approval step.

## Check your download

Each release includes `SHA256SUMS.txt`, with one line per installer. Compute your file's SHA-256 and compare it
with that file's line:

- macOS: `shasum -a 256 DataProbe-<version>-macos-arm64.dmg`
- Linux: `sha256sum DataProbe-<version>-linux-x64.deb`
- Windows PowerShell: `Get-FileHash .\DataProbe-<version>-windows-x64-setup.exe -Algorithm SHA256`

A matching checksum shows that your file is the one published in the release. It doesn't verify who
published it.

## Update DataProbe

Quit DataProbe, then download and install the newer release the same way. DataProbe keeps your settings,
saved mappings and projects in a separate workspace folder, so updating doesn't remove them:

- macOS and Linux: `~/.config/dataprobe/`
- Windows: `%LOCALAPPDATA%\HDC Labs\DataProbe\`

Your Lance datasets stay where they are. DataProbe never changes them.

## Open the demo

Launch **DataProbe** and choose **Explore demo**. The demo uses synthetic records stored on your computer.
Continue to [Getting started](getting-started.md#try-the-built-in-demo) to run your first query and open your
own Lance tables.
