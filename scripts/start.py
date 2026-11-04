#!/usr/bin/env python3
"""Prepare and supervise this checkout's real desktop/browser runtime."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / '.runtime'


def environment():
    """Find an installed Rust toolchain without relying on shell login files."""
    env = os.environ.copy()
    for key, value in os.environ.items():
        if key.startswith('PROBE_'):
            env['GRAPH_EXPLORER_' + key[len('PROBE_'):]] = value
            env.pop(key, None)
    if sys.platform == 'darwin':
        env.setdefault('MACOSX_DEPLOYMENT_TARGET', '11.0')
    if not shutil.which('cargo'):
        bins = list((Path.home() / '.rustup/toolchains').glob('stable-*/bin'))
        if bins:
            env['PATH'] = str(bins[0]) + os.pathsep + env.get('PATH', '')
    for tool in ('cargo', 'node', 'npm', 'protoc'):
        if not shutil.which(tool, path=env['PATH']):
            raise RuntimeError(f'Missing {tool}. Install Rust (rustup), Node 22+, and protobuf (protoc), then retry just start.')
    env.setdefault('GRAPH_EXPLORER_ROOT', str(RUNTIME / 'data'))
    return env


def run(command, env):
    subprocess.run(command, cwd=ROOT, env=env, check=True)


def prepare(env):
    """Lockfile changes trigger npm synchronization; startup preserves existing data."""
    RUNTIME.mkdir(exist_ok=True)
    digest = hashlib.sha256((ROOT / 'package-lock.json').read_bytes()).hexdigest()
    stamp = RUNTIME / 'npm.sha256'
    if not (ROOT / 'node_modules').exists() or not stamp.exists() or stamp.read_text() != digest:
        run(['npm', 'ci', '--no-audit', '--no-fund'], env)
        stamp.write_text(digest)
    run(['cargo', 'build', '--locked', '-p', 'explorer-server'], env)
    if Path(env['GRAPH_EXPLORER_ROOT']).resolve() == (RUNTIME / 'data').resolve():
        run([str(ROOT / 'target/debug/explorer-server'), '--generate-demo'], env)
    elif not Path(env['GRAPH_EXPLORER_ROOT']).is_dir():
        raise RuntimeError('GRAPH_EXPLORER_ROOT must name an existing directory. Custom source roots are never initialized.')
    run(['npm', 'run', 'build'], env)


def process_start(pid):
    return subprocess.run(['ps', '-p', str(pid), '-o', 'lstart='], capture_output=True, text=True).stdout.strip()


def live(record):
    return bool(record.get('started')) and process_start(record['pid']) == record['started']


def stale(record, binary):
    """True when the binary was rebuilt after the recorded process started."""
    started = time.mktime(time.strptime(record['started'], '%a %b %d %H:%M:%S %Y'))
    return binary.exists() and binary.stat().st_mtime > started


def terminate(record):
    os.killpg(record['pid'], signal.SIGTERM)
    for _ in range(40):
        if not live(record):
            return
        time.sleep(.25)
    raise RuntimeError(f'Process {record["pid"]} did not stop; stop it and retry.')


def start(mode, env):
    record_path = RUNTIME / f'{mode}.json'
    record = json.loads(record_path.read_text()) if record_path.exists() else None
    if record and live(record):
        if mode != 'web':
            print(f'{mode} is already running. Use just stop to stop this checkout.')
            return
        # The browser service does not reload itself, so rebuild and replace an outdated process.
        prepare(env)
        if not stale(record, ROOT / 'target/debug/explorer-server'):
            print('web is already running the current build: http://127.0.0.1:' + env.get('GRAPH_EXPLORER_PORT', '3917'))
            return
        print(f'Restarting web: the running service started {record["started"]}, before the latest build.')
        terminate(record)
    else:
        prepare(env)
    command = [str(ROOT / 'target/debug/explorer-server')] if mode == 'web' else ['npm', 'run', 'desktop']
    log = (RUNTIME / f'{mode}.log').open('a')
    log_offset = log.tell()
    process = subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=log, start_new_session=True)
    log.close()
    record_path.write_text(json.dumps({'pid': process.pid, 'started': process_start(process.pid)}))
    if mode == 'desktop':
        print('Building and opening Tauri. Log: ' + str(RUNTIME / 'desktop.log'))
        for _ in range(1800):
            if process.poll() is not None:
                raise RuntimeError(f'Desktop failed to start. Read {RUNTIME / "desktop.log"}.')
            with (RUNTIME / 'desktop.log').open() as output:
                output.seek(log_offset)
                if 'GRAPH_EXPLORER_DESKTOP_READY' in output.read():
                    print('Probe desktop ready.')
                    return
            time.sleep(.5)
        os.killpg(process.pid, signal.SIGTERM)
        raise RuntimeError('Desktop startup exceeded 15 minutes; inspect .runtime/desktop.log.')
    url = 'http://127.0.0.1:' + env.get('GRAPH_EXPLORER_PORT', '3917')
    for _ in range(120):
        if process.poll() is not None:
            raise RuntimeError(f'Service failed to start. Read {RUNTIME / "web.log"}; the port may already be in use.')
        try:
            with urllib.request.urlopen(url + '/api/health', timeout=1) as response:
                if response.status == 200:
                    print('Probe ready: ' + url)
                    if sys.platform == 'darwin' and not env.get('GRAPH_EXPLORER_NO_OPEN'):
                        subprocess.run(['open', '-a', 'Google Chrome', url], check=False)
                    return
        except OSError:
            time.sleep(.25)
    process.terminate()
    raise RuntimeError('Service readiness timed out; inspect .runtime/web.log.')


def desktop_icon(env):
    """Build the current macOS bundle and add a non-destructive Desktop shortcut."""
    if sys.platform != 'darwin':
        raise RuntimeError('Desktop icons are supported by this recipe on macOS only.')
    run(['npm', 'run', 'desktop:build'], env)
    app = ROOT / 'target/debug/bundle/macos/Probe.app'
    if not app.is_dir():
        raise RuntimeError('Desktop app bundle is missing: ' + str(app))
    shortcut = Path.home() / 'Desktop/Probe.app'
    if shortcut.is_symlink() and shortcut.resolve() == app.resolve():
        print('Desktop shortcut already points to ' + str(app))
    elif shortcut.exists() or shortcut.is_symlink():
        raise RuntimeError('Desktop item already exists: ' + str(shortcut) + '. Move it before retrying.')
    else:
        shortcut.symlink_to(app)
        print('Desktop shortcut ready: ' + str(shortcut))


def stop():
    """Stop only process groups recorded by this checkout, checking PID reuse."""
    for path in RUNTIME.glob('*.json'):
        if path.stem not in ('web', 'desktop'):
            continue
        record = json.loads(path.read_text())
        if live(record):
            os.killpg(record['pid'], signal.SIGTERM)
            print('Stopped ' + path.stem)
        path.unlink(missing_ok=True)


if __name__ == '__main__':
    os.chdir(ROOT)
    mode = sys.argv[1] if len(sys.argv) > 1 else 'desktop'
    try:
        icon = sys.argv[2:] == ['--desktop-icon']
        if len(sys.argv) > 2 and not icon:
            raise RuntimeError('Use --desktop-icon only with desktop startup.')
        if mode == 'stop':
            if icon:
                raise RuntimeError('Use --desktop-icon only with desktop startup.')
            stop()
        elif mode in ('desktop', 'web'):
            if icon and mode != 'desktop':
                raise RuntimeError('Use --desktop-icon only with desktop startup.')
            env = environment()
            start(mode, env)
            if icon:
                desktop_icon(env)
        else:
            raise RuntimeError('Use just start, just start desktop --desktop-icon, just start web, or just stop.')
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
