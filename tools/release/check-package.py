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
import os

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory', type=Path)
parser.add_argument('--seven-zip', default=shutil.which('7z') or r'C:\Program Files\7-Zip\7z.exe')
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
version = json.loads((root/'desktop/package.json').read_text(encoding='utf-8'))['version']
installer = f'Noxtrail_{version}_x64-setup.exe'
suffix = version.split('+', 1)[0].partition('-')[2].split('.')[0]
channel = 'stable' if not suffix else 'beta' if suffix in ('beta', 'rc') else 'dev'
feed_name = {'stable':'latest.json', 'beta':'beta.json', 'dev':'dev.json'}[channel]
expected = {installer, installer+'.sig', feed_name, 'SHA256SUMS', 'LICENSE', 'NOTICE'}
if (args.directory/'version.json').exists():
    expected.add('version.json')
user_installer = f'Noxtrail_{version}_x64-user-setup.exe'
has_user = (args.directory/user_installer).exists()
if has_user:
    expected.update({user_installer, user_installer+'.sig'})
actual = {p.name for p in args.directory.iterdir()}
if actual != expected:
    raise SystemExit(f'Unexpected release contents: missing={sorted(expected-actual)}, extra={sorted(actual-expected)}')
feed = json.loads((args.directory/feed_name).read_text(encoding='utf-8'))
assert feed['version'] == version, 'Update feed version mismatch'
assert feed.get('channel', 'stable') == channel
if 'version.json' in expected:
    assert (args.directory/'version.json').read_bytes() == (args.directory/feed_name).read_bytes()
platforms = feed['platforms']
assert set(platforms) == ({'windows-x86_64', 'windows-x86_64-user'} if has_user else {'windows-x86_64'}), 'Only Windows installers are released'
asset = platforms['windows-x86_64']
assert asset['url'] == f'https://github.com/polkovniksyaz/noxtrail/releases/download/v{version}/{installer}'
assert asset['signature'] == (args.directory/(installer+'.sig')).read_text(encoding='utf-8').strip()
signature_text = base64.b64decode(asset['signature'], validate=True).decode('utf-8')
trusted = next(line for line in signature_text.splitlines() if line.startswith('trusted comment:'))
assert f'\tversion:{version}' in trusted, 'Signature is not bound to the announced version'
digest = hashlib.sha256((args.directory/installer).read_bytes()).hexdigest()
sums = f'{digest}  {installer}\n'
for target, name in [('windows-x86_64', installer)] + ([('windows-x86_64-user', user_installer)] if has_user else []):
    item = platforms[target]
    artifact = (args.directory/name).read_bytes()
    checksum = hashlib.sha256(artifact).hexdigest()
    assert item['url'] == f'https://github.com/polkovniksyaz/noxtrail/releases/download/v{version}/{name}'
    assert item['signature'] == (args.directory/(name+'.sig')).read_text(encoding='utf-8').strip()
    assert item.get('size', len(artifact)) == len(artifact)
    assert item.get('sha256', checksum) == checksum
    if target.endswith('-user'):
        sums += f'{checksum}  {name}\n'
assert (args.directory/'SHA256SUMS').read_text(encoding='utf-8') == sums
for name in ['LICENSE', 'NOTICE']:
    assert (args.directory/name).read_bytes() == (root/name).read_bytes(), f'{name} differs from source'
listing = subprocess.check_output([args.seven_zip, 'l', '-slt', str(args.directory/installer)], encoding='utf-8')
payload = [line.removeprefix('Path = ') for line in listing.splitlines() if line.startswith('Path = ')][1:]
app_files = sorted(p for p in payload if not p.startswith('$PLUGINSDIR'))
assert app_files == ['noxtrail-agent.exe', 'noxtrail-desktop.exe', 'uninstall.exe'], app_files
execution_levels = {}
if os.name == 'nt':
    import ctypes
    dll = ctypes.WinDLL('kernel32', use_last_error=True)
    dll.LoadLibraryExW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_uint]
    dll.LoadLibraryExW.restype = ctypes.c_void_p
    dll.FindResourceW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    dll.FindResourceW.restype = ctypes.c_void_p
    dll.LoadResource.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    dll.LoadResource.restype = ctypes.c_void_p
    dll.LockResource.argtypes = [ctypes.c_void_p]
    dll.LockResource.restype = ctypes.c_void_p
    dll.SizeofResource.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    dll.SizeofResource.restype = ctypes.c_uint
    dll.FreeLibrary.argtypes = [ctypes.c_void_p]
    for name in [installer] + ([user_installer] if has_user else []):
        # LOAD_LIBRARY_AS_DATAFILE: inspect resources without executing the installer.
        module = dll.LoadLibraryExW(str((args.directory/name).resolve()), None, 2)
        assert module, ctypes.get_last_error()
        try:
            resource = dll.FindResourceW(module, ctypes.c_void_p(1), ctypes.c_void_p(24))
            assert resource, 'Installer application manifest is missing'
            data = ctypes.string_at(dll.LockResource(dll.LoadResource(module, resource)), dll.SizeofResource(module, resource))
            manifest = data.decode('utf-8-sig')
            import re
            level = re.search(r'requestedExecutionLevel\s+level=["\']([^"\']+)', manifest).group(1)
            execution_levels[name] = level
            assert level == ('asInvoker' if name == user_installer else 'highestAvailable'), level
        finally:
            dll.FreeLibrary(module)
print(json.dumps({'version': version, 'source_files': len(subprocess.check_output(['git', 'ls-files', '-z'], cwd=root).split(b'\0'))-1,
                  'release_files': sorted(actual), 'installed_files': app_files, 'execution_levels': execution_levels, 'sha256': digest}, indent=2))
