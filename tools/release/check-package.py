#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright 2026 polkovniksyaz
"""Verify the Windows release file set, checksums and NSIS payload (requires 7-Zip)."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', type=Path)
parser.add_argument('--seven-zip', default=shutil.which('7z') or r'C:\Program Files\7-Zip\7z.exe')
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
version = json.loads((root/'desktop/package.json').read_text(encoding='utf-8'))['version']
installer = f'Noxtrail_{version}_x64-setup.exe'
expected = {installer, installer+'.sig', 'latest.json', 'SHA256SUMS', 'LICENSE', 'NOTICE'}
actual = {p.name for p in args.directory.iterdir()}
if actual != expected:
    raise SystemExit(f'Unexpected release contents: missing={sorted(expected-actual)}, extra={sorted(actual-expected)}')
feed = json.loads((args.directory/'latest.json').read_text(encoding='utf-8'))
assert feed['version'] == version, 'Update feed version mismatch'
platforms = feed['platforms']
assert set(platforms) == {'windows-x86_64'}, 'Only the Windows build is released'
asset = platforms['windows-x86_64']
assert asset['url'] == f'https://github.com/polkovniksyaz/noxtrail/releases/download/v{version}/{installer}'
assert asset['signature'] == (args.directory/(installer+'.sig')).read_text(encoding='utf-8').strip()
signature_text = base64.b64decode(asset['signature'], validate=True).decode('utf-8')
trusted = next(line for line in signature_text.splitlines() if line.startswith('trusted comment:'))
assert f'\tversion:{version}' in trusted, 'Signature is not bound to the announced version'
digest = hashlib.sha256((args.directory/installer).read_bytes()).hexdigest()
assert (args.directory/'SHA256SUMS').read_text(encoding='utf-8').strip() == f'{digest}  {installer}'
for name in ['LICENSE', 'NOTICE']:
    assert (args.directory/name).read_bytes() == (root/name).read_bytes(), f'{name} differs from source'
listing = subprocess.check_output([args.seven_zip, 'l', '-slt', str(args.directory/installer)], encoding='utf-8')
payload = [line.removeprefix('Path = ') for line in listing.splitlines() if line.startswith('Path = ')][1:]
app_files = sorted(p for p in payload if not p.startswith('$PLUGINSDIR'))
assert app_files == ['noxtrail-agent.exe', 'noxtrail-desktop.exe', 'uninstall.exe'], app_files
print(json.dumps({'version': version, 'source_files': len(subprocess.check_output(['git', 'ls-files', '-z'], cwd=root).split(b'\0'))-1,
                  'release_files': sorted(actual), 'installed_files': app_files, 'sha256': digest}, indent=2))
