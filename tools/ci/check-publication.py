#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright 2026 polkovniksyaz
"""Check the source snapshot, required notices and local README assets."""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
paths = set(subprocess.check_output(
    ['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT
).decode().split('\0'))
errors = []
for name in sorted(paths):
    path = ROOT / name
    if not name or not path.is_file():
        continue
    if name.startswith(('.claude/', '.codex/', 'target/', 'node_modules/', 'release/', 'site/', 'docs/upstream-workflows/')):
        errors.append(f'Local/generated file included: {name}')
    public_test_cert = name in {'agent/testdata/proxy-tls/ca.pem', 'agent/testdata/proxy-tls/proxy.pem'}
    if path.suffix.lower() in {'.db', '.sqlite', '.sqlite3', '.exe', '.p12', '.pem'} and not public_test_cert:
        errors.append(f'Runtime data or binary included: {name}')
    public_test_key = name == 'agent/testdata/proxy-tls/proxy.key'
    if path.suffix.lower() in {'.key', '.pfx'} and not public_test_key:
        errors.append(f'Private key file included: {name}')
    if path.stat().st_size < 5_000_000 and path.suffix.lower() not in {'.png', '.jpg', '.ico', '.icns', '.bmp'}:
        data = path.read_bytes()
        for token in [rb'gh[pousr]_[A-Za-z0-9]{30,}', rb'github_pat_[A-Za-z0-9_]{30,}',
                      rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', rb'minisign encrypted secret key\s*\r?\n']:
            if not public_test_key and re.search(token, data):
                errors.append(f'Possible credential in {name}')
    if path.suffix in {'.rs', '.ts', '.tsx', '.py', '.sh'} and not name.startswith(('core/patches/', 'agent/vendor/')):
        first = '\n'.join(path.read_text(encoding='utf-8-sig').splitlines()[:5])
        if 'SPDX-License-Identifier:' not in first:
            errors.append(f'Missing SPDX header: {name}')
for name in ['LICENSE', 'NOTICE', 'core/patches/LICENSE', 'docs/UPSTREAM.md',
             'assets/social-preview.png', 'assets/screenshots/workspace.png']:
    if not (ROOT/name).is_file():
        errors.append(f'Missing publication asset: {name}')
for name in ['README.md', 'README.ru.md']:
    content = (ROOT/name).read_text(encoding='utf-8')
    for required in ['polkovniksyaz', 'furyteamtop/fury-antidetect-browser', 'Shapovalov', 'AGPL']:
        if required not in content:
            errors.append(f'{name}: missing attribution/license {required}')
    links = re.findall(r'\]\(([^)#]+)(?:#[^)]*)?\)|(?:src|href)="([^"#]+)"', content)
    for pair in links:
        link = next(value for value in pair if value)
        if '://' not in link and not (ROOT/link).exists():
            errors.append(f'{name}: missing local link {link}')
if errors:
    print('\n'.join(errors))
    sys.exit(1)
print('Publication checks passed: notices, README assets, SPDX and source-only paths.')
