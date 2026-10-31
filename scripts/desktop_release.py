#!/usr/bin/env python3
"""Build native installers, verify their contents, and generate per-build download docs."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
if sys.version_info < (3, 12):
    sys.exit('Desktop release tooling requires Python 3.12+. Select that interpreter and retry.')
import tomllib

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / 'apps/desktop/src-tauri/tauri.conf.json'
TARGETS = {
    'aarch64-apple-darwin': ('macOS Apple Silicon', 'dmg'),
    'x86_64-apple-darwin': ('macOS Intel', 'dmg'),
    'x86_64-pc-windows-msvc': ('Windows x64', 'nsis'),
    'x86_64-unknown-linux-gnu': ('Linux x64', 'appimage,deb'),
}
START = '<!-- desktop-build:start -->'
END = '<!-- desktop-build:end -->'


def run(args, **options):
    """Resolve Windows command shims as well as native executables; never invoke a shell."""
    executable = shutil.which(str(args[0])) or str(args[0])
    return subprocess.run([executable, *map(str, args[1:])], cwd=ROOT, check=True, **options)


def metadata():
    """Keep npm, Cargo and Tauri versions in agreement before producing a build."""
    package = json.loads((ROOT/'package.json').read_text())
    config = json.loads(CONFIG.read_text())
    cargo = tomllib.loads((CONFIG.parent/'Cargo.toml').read_text())['package']
    lock = json.loads((ROOT/'package-lock.json').read_text())
    version = package['version']
    rust_lock = tomllib.loads((ROOT/'Cargo.lock').read_text())
    assert next(p['version'] for p in rust_lock['package'] if p['name']==cargo['name']) == version, 'Desktop Cargo lock version differs'
    assert re.fullmatch(r'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?', version), 'Use a SemVer desktop version'
    assert config['version'] == cargo['version'] == lock['version'] == lock['packages']['']['version'] == version, 'Desktop versions differ; update npm, npm lock, desktop Cargo and Tauri together'
    assert START in (ROOT/'README.md').read_text() and END in (ROOT/'README.md').read_text(), 'README is missing generated build markers'
    for icon in config['bundle']['icon']:
        assert (CONFIG.parent/icon).is_file(), f'Missing installer icon: {icon}'
    return config, cargo, version


def prepare():
    """Prepare distributable backend resources without creating an installation or secrets."""
    metadata()
    if (ROOT/'scripts/runtime.py').exists():
        import runtime
        runtime.RUNTIME.mkdir(exist_ok=True)
        runtime.bundle()
        assert not (runtime.RUNTIME/'backend-bundle/.runtime').exists()
        assert not (runtime.RUNTIME/'backend-bundle/.env').exists()


def output(target):
    return ROOT/'target'/target/'release'


def binary(target):
    _, cargo, _ = metadata()
    return output(target)/(cargo['name'] + ('.exe' if 'windows' in target else ''))


def self_test(executable, target):
    """Exercise the actual desktop executable without touching the user's workspace."""
    # macOS rejects executable paths containing symlinks, including /var -> /private/var.
    executable = Path(executable).resolve(strict=True)
    try:
        result = run([executable, '--self-test'], capture_output=True, text=True)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f'Desktop self-test failed: {error.stdout} {error.stderr}') from error
    assert 'DESKTOP_SELF_TEST_OK' in result.stdout, result.stdout + result.stderr
    assert ('aarch64' if target.startswith('aarch64') else 'x86_64') in result.stdout, 'Native executable architecture differs from target'
    print(result.stdout.strip())


def verify_packages(target):
    """Inspect and smoke-test the produced native package, rather than only a source build."""
    config, cargo, _ = metadata()
    release = output(target)
    if 'apple' in target:
        dmg = next((release/'bundle/dmg').glob('*.dmg'))
        run(['hdiutil', 'verify', dmg], stdout=subprocess.DEVNULL)
        with tempfile.TemporaryDirectory(prefix='desktop-dmg-') as mount:
            run(['hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg], stdout=subprocess.DEVNULL)
            try:
                installed = Path(mount)/f"{config['productName']}.app/Contents/MacOS/{cargo['name']}"
                run(['codesign', '--verify', '--deep', '--strict', installed.parents[2]])
                self_test(installed, target)
            finally:
                run(['hdiutil', 'detach', mount], stdout=subprocess.DEVNULL)
    elif 'windows' in target:
        setup = next((release/'bundle/nsis').glob('*-setup.exe'))
        with tempfile.TemporaryDirectory(prefix='desktop-nsis-') as scratch:
            destination = Path(scratch)/'installed'
            # NSIS /D must be the last argument and must not be wrapped in quotes.
            run([setup, '/S', f'/D={destination}'])
            installed = destination/(cargo['name']+'.exe')
            assert installed.is_file(), f'Installer did not create {installed}'
            self_test(installed, target)
            uninstaller = destination/'uninstall.exe'
            if uninstaller.exists():
                run([uninstaller, '/S', f'_?={destination}'])
    else:
        deb = next((release/'bundle/deb').glob('*.deb'))
        run(['dpkg-deb', '--info', deb], stdout=subprocess.DEVNULL)
        with tempfile.TemporaryDirectory(prefix='desktop-deb-') as scratch:
            run(['dpkg-deb', '--extract', deb, scratch])
            self_test(Path(scratch)/'usr/bin'/cargo['name'], target)
        appimage = next((release/'bundle/appimage').glob('*.AppImage'))
        appimage.chmod(appimage.stat().st_mode | 0o111)
        result = run([appimage, '--appimage-extract-and-run', '--self-test'], capture_output=True, text=True)
        assert 'DESKTOP_SELF_TEST_OK' in result.stdout, result.stdout + result.stderr


def collect(target, mode):
    """Only stage verified installer formats; checks never upload an unsigned raw executable."""
    config, cargo, version = metadata()
    directory = ROOT/'.runtime/desktop-artifacts'/target
    if directory.exists(): shutil.rmtree(directory)
    directory.mkdir(parents=True, exist_ok=True)
    files = []
    if mode != 'check':
        verify_packages(target)
        extensions = ['.dmg'] if 'apple' in target else ['.exe'] if 'windows' in target else ['.AppImage', '.deb']
        for extension in extensions:
            folder = {'.dmg':'dmg','.exe':'nsis','.AppImage':'appimage','.deb':'deb'}[extension]
            found = list((output(target)/'bundle'/folder).glob('*'+extension))
            assert len(found) == 1, f'Expected one {extension} installer, found {len(found)}'
            original = found[0]
            slug = config['productName'].lower().replace(' ', '-')
            name = f'{slug}-{version}-{target}{extension}'
            shutil.copy2(original, directory/name)
            digest = hashlib.file_digest((directory/name).open('rb'), 'sha256').hexdigest()
            files.append({'name': name, 'sha256': digest, 'bytes': (directory/name).stat().st_size})
        (directory/'SHA256SUMS.txt').write_text(''.join(f"{f['sha256']}  {f['name']}\n" for f in files))
    record = {'version': version, 'product': config['productName'], 'target': target,
              'platform': TARGETS[target][0], 'mode': mode, 'publisherSigning': 'none',
              'macosSignature': 'ad-hoc' if 'apple' in target else None,
              'commit': os.environ.get('GITHUB_SHA') or run(['git','rev-parse','HEAD'], capture_output=True, text=True).stdout.strip(),
              'runId': os.environ.get('GITHUB_RUN_ID'), 'runAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
              'builtAt': datetime.now(timezone.utc).isoformat(), 'files': files, 'selfTest': 'passed'}
    (directory/'build.json').write_text(json.dumps(record, indent=2)+'\n')
    print(json.dumps(record, indent=2))


def transient_bundle_failure(target, detail):
    """Only retry the observed macOS disk-image eject race; keep real failures fatal."""
    return 'apple' in target and 'hdiutil' in detail.lower() and 'resource busy' in detail.lower()


def build(target, mode):
    """Use native GitHub runners; normal development bundles keep their existing commands."""
    assert target in TARGETS
    prepare()
    env = os.environ.copy()
    env['CI'] = 'true'
    if 'apple' in target:
        env['APPLE_SIGNING_IDENTITY'] = '-'
        env['MACOSX_DEPLOYMENT_TARGET'] = '11.0'
    run(['npm', 'run', 'desktop:release', '--', '--target', target, '--ci', '--no-bundle', '--', '--locked'], env=env)
    self_test(binary(target), target)
    if mode != 'check':
        for attempt in range(2):
            print(f'Packaging {target}, attempt {attempt+1}', flush=True)
            try:
                bundled = run(['npm','run','desktop:bundle','--','--target',target,'--ci','--bundles',TARGETS[target][1]], env=env, capture_output=True, text=True)
                print(bundled.stdout+bundled.stderr, flush=True)
                break
            except subprocess.CalledProcessError as error:
                detail = (error.stdout or '')+(error.stderr or '')
                print(detail, flush=True)
                if attempt or not transient_bundle_failure(target, detail): raise
                time.sleep(5)
    collect(target, mode)


def render(records, artifact_urls, release_url=None):
    """Render documentation only from a complete, matching set of successful native builds."""
    assert len(records) == len(TARGETS) and {r['target'] for r in records} == set(TARGETS), 'Missing platform build'
    assert len({(r['commit'],r['version'],r['mode']) for r in records}) == 1, 'Mixed build revisions'
    first = records[0]
    repo = os.environ['GITHUB_REPOSITORY']
    run_url = f"https://github.com/{repo}/actions/runs/{first['runId']}"
    lines = ['## Latest desktop build', '', '**Internal builds without verified publisher signing.**', '',
             f"Version **{first['version']}** · source `{first['commit']}` · [GitHub build]({run_url})", '',
             '| Platform | Result | Download |', '|---|---|---|']
    for record in sorted(records, key=lambda r:r['platform']):
        target = record['target']
        link = release_url or artifact_urls.get(target, run_url)
        text = 'Release installers' if release_url else 'Build artifacts (GitHub login required)'
        if record['mode'] == 'check': text = 'Compile/self-test only; no installer'
        lines.append(f"| {record['platform']} | passed | [{text}]({link}) |")
    lines += ['', 'SHA-256 checksums accompany every installer. Checksums detect changed downloads; they do not verify the publisher.', '',
              'macOS builds use ad-hoc signing and are not notarized. Windows installers are unsigned. Organization security policy may block installation.', '',
              '[Installation instructions](installation.md)', '']
    return '\n'.join(lines)


def update_readme(readme, text):
    """Replace only the generated build block, including on main before its first build."""
    assert readme.count(START) == readme.count(END) <= 1, 'Invalid README build markers'
    assert START not in readme or readme.index(START) < readme.index(END), 'Reversed README build markers'
    block = START+'\n'+text.replace('(installation.md)','(docs/installation.md)')+'\n'+END
    if START not in readme:
        return readme.rstrip()+'\n\n## Desktop installers\n\n'+block+'\n'
    return readme.split(START)[0]+block+readme.split(END)[1]


def readme_at(ref, directory=ROOT):
    """A new repository may not have a README on its default branch yet."""
    git = ['git', '-C', directory]
    exists = run([*git, 'ls-tree', '--name-only', ref, '--', 'README.md'], capture_output=True, text=True).stdout.strip()
    return run([*git, 'show', f'{ref}:README.md'], capture_output=True, text=True).stdout if exists else ''


def summarize(directory, publish=False):
    """Aggregate verified artifacts, optionally publish a tag, and open a docs-only PR."""
    records = [json.loads(p.read_text()) for p in Path(directory).rglob('build.json')]
    repo = os.environ['GITHUB_REPOSITORY']
    run_id = os.environ['GITHUB_RUN_ID']
    artifacts = json.loads(run(['gh','api',f'repos/{repo}/actions/runs/{run_id}/artifacts?per_page=100'],capture_output=True,text=True).stdout)['artifacts']
    urls = {a['name'].removeprefix('desktop-'):f"https://github.com/{repo}/actions/runs/{run_id}/artifacts/{a['id']}" for a in artifacts}
    text = render(records, urls)
    release_url = None
    if publish:
        version = records[0]['version']
        tag = f'v{version}'
        assert os.environ.get('GITHUB_REF') == 'refs/tags/'+tag, 'Release tag must match the app version'
        assert all(r['mode']=='release' for r in records)
        notes = ROOT/'.runtime/desktop-release-notes.md'
        notes.parent.mkdir(exist_ok=True)
        notes.write_text(text)
        # Published releases are immutable; a maintainer must resolve an existing tag/draft.
        existing = subprocess.run(['gh','release','view',tag,'--repo',repo],capture_output=True)
        assert existing.returncode != 0, 'Release already exists; do not overwrite installer assets'
        run(['gh','release','create',tag,'--repo',repo,'--verify-tag','--draft','--title',f"{records[0]['product']} {version} — unsigned internal build",'--notes-file',notes])
        paths = []
        for record in records:
            for file in record['files']:
                found = list(Path(directory).rglob(file['name']))
                assert len(found)==1 and hashlib.file_digest(found[0].open('rb'),'sha256').hexdigest()==file['sha256'], 'Installer checksum mismatch'
                paths.append(found[0])
        checksums = notes.with_name('SHA256SUMS.txt')
        checksums.write_text(''.join(f"{f['sha256']}  {f['name']}\n" for r in records for f in r['files']))
        manifest = notes.with_name('build-info.json')
        manifest.write_text(json.dumps(records,indent=2)+'\n')
        run(['gh','release','upload',tag,'--repo',repo,*paths,checksums,manifest])
        run(['gh','release','edit',tag,'--repo',repo,'--draft=false'])
        release_url = f'https://github.com/{repo}/releases/tag/{tag}'
        text = render(records, urls, release_url)
    # Start on main so an installer feature branch can never enter the documentation PR.
    installation = (ROOT/'docs/installation.md').read_text()
    run(['git','fetch','origin','main:refs/remotes/origin/main'])
    source_readme = readme_at('origin/main')
    branch = 'codex/desktop-build-docs'
    paths = ['README.md','docs/installation.md','docs/latest-build.md','docs/latest-build.json']
    opened = json.loads(run(['gh','pr','list','--repo',repo,'--base','main','--head',branch,'--state','open','--json','number'],capture_output=True,text=True).stdout)
    fetched = subprocess.run(['git','fetch','origin',branch],cwd=ROOT,capture_output=True)
    previous = run(['git','rev-parse','FETCH_HEAD'],capture_output=True,text=True).stdout.strip() if fetched.returncode == 0 else None
    if previous and opened:
        run(['git','switch','-C',branch,'FETCH_HEAD'])
    else:
        if previous:
            prior_paths = run(['git','diff','--name-only',f'origin/main...{previous}'],capture_output=True,text=True).stdout.splitlines()
            assert set(prior_paths) <= set(paths), 'Existing documentation branch contains application changes'
        # A fresh base avoids add/add conflicts after a previous PR was squash-merged.
        run(['git','switch','-C',branch,'origin/main'])
    readme = update_readme(source_readme, text)
    (ROOT/'README.md').write_text(readme)
    (ROOT/'docs').mkdir(exist_ok=True)
    (ROOT/'docs/installation.md').write_text(installation)
    (ROOT/'docs/latest-build.md').write_text(text)
    (ROOT/'docs/latest-build.json').write_text(json.dumps(records,indent=2)+'\n')
    run(['git','add',*paths])
    changed = subprocess.run(['git','diff','--cached','--quiet'],cwd=ROOT).returncode
    if changed:
        run(['git','-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m',f'docs: record desktop build {run_id}'])
    changed_paths = run(['git','diff','--name-only','origin/main...HEAD'],capture_output=True,text=True).stdout.splitlines()
    assert set(changed_paths) <= set(paths), 'Documentation PR contains application changes'
    if changed:
        lease = [f'--force-with-lease=refs/heads/{branch}:{previous}'] if previous and not opened else []
        run(['git','push',*lease,'origin',f'HEAD:{branch}'])
    body = ROOT/'.runtime/desktop-docs-pr.md'
    body.parent.mkdir(exist_ok=True)
    body.write_text(f"Update installer downloads and build records for source `{records[0]['commit']}`.\n\nAll four native desktop checks passed in [GitHub build](https://github.com/{repo}/actions/runs/{run_id}). These are internal builds without verified publisher signing.\n\nOnly README and documentation files change. Application code is excluded. This PR is not merged automatically.\n")
    title = f'docs: update desktop build ({records[0]["version"]})'
    if opened:
        run(['gh','pr','edit',str(opened[0]['number']),'--repo',repo,'--title',title,'--body-file',body])
    else:
        run(['gh','pr','create','--repo',repo,'--base','main','--head',branch,'--title',title,'--body-file',body])
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with Path(summary).open('a') as stream: stream.write(text)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['check','prepare','build','summarize'])
    parser.add_argument('--target', choices=TARGETS)
    parser.add_argument('--mode', choices=['check','dry_run','release'],default='dry_run')
    parser.add_argument('--artifacts', default='.runtime/downloaded-desktop')
    parser.add_argument('--publish', action='store_true')
    args = parser.parse_args()
    if args.command=='check': metadata()
    elif args.command=='prepare': prepare()
    elif args.command=='build': build(args.target,args.mode)
    else: summarize(args.artifacts,args.publish)


if __name__=='__main__':
    main()
