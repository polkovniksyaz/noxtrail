#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright 2026 polkovniksyaz
"""Exercise installer hooks in isolated Windows folders; no app/registry changes."""
import argparse
import ctypes
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--work-root', type=Path, required=True)
parser.add_argument('--nsis', type=Path, default=Path(os.environ.get('LOCALAPPDATA', '.'))/'tauri/NSIS/makensis.exe')
args = parser.parse_args()
if os.name != 'nt':
    raise SystemExit('This integration check requires Windows and NSIS.')
repo = Path(__file__).resolve().parents[2]
args.work_root.mkdir(parents=True, exist_ok=True)
work = Path(tempfile.mkdtemp(prefix='hooks-', dir=args.work_root))
(work/'payload.txt').write_text('Noxtrail installer test payload\n', encoding='utf-8')
script = r'''
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "Noxtrail isolated installer hook check"
OutFile "@WORK@\setup-test.exe"
!include LogicLib.nsh
!include FileFunc.nsh
!include Win\RestartManager.nsh
LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Russian.nlf"
Var UpdateMode
!include "@REPO@\desktop\src-tauri\installer\hooks.nsh"
Section
  SetOutPath "$INSTDIR"
  !insertmacro NSIS_HOOK_PREINSTALL
  File /oname=noxtrail-desktop.exe "@WORK@\payload.txt"
  File /oname=noxtrail-agent.exe "@WORK@\payload.txt"
  WriteUninstaller "$INSTDIR\uninstall-test.exe"
SectionEnd
Section Uninstall
  !insertmacro NoxtrailCheckFiles "un."
SectionEnd
'''.replace('@WORK@', str(work)).replace('@REPO@', str(repo))
(work/'test.nsi').write_text(script, encoding='utf-8-sig')
compile_result = subprocess.run([str(args.nsis), '/INPUTCHARSET', 'UTF8', str(work/'test.nsi')], capture_output=True, text=True, encoding='utf-8', errors='replace', creationflags=subprocess.CREATE_NO_WINDOW)
(work/'compile.log').write_text(compile_result.stdout+compile_result.stderr, encoding='utf-8')
assert compile_result.returncode == 0, f'NSIS compile failed; see {work}/compile.log'

def install(destination):
    # NSIS /D must be last and unquoted, including when the path has spaces.
    command = subprocess.list2cmdline([str(work/'setup-test.exe'), '/S'])+' /D='+str(destination)
    return subprocess.run(command, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=40).returncode

results = {}
# An unrelated process with the agent's image name must survive installation.
unrelated = work/'unrelated'; unrelated.mkdir()
shutil.copyfile(Path(os.environ['WINDIR'])/'System32/ping.exe', unrelated/'noxtrail-agent.exe')
process = subprocess.Popen([str(unrelated/'noxtrail-agent.exe'), '-t', '127.0.0.1'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
try:
    target = work/'Другой диск'/'Program Files'/'Noxtrail'
    assert install(target) == 0
    assert (target/'noxtrail-desktop.exe').read_bytes() == (work/'payload.txt').read_bytes()
    assert (target/'noxtrail-agent.exe').is_file()
    assert process.poll() is None, 'Installer stopped an unrelated agent process'
    results['custom_path_spaces_unicode_and_unrelated_process'] = True

    denied = work/'denied'; denied.mkdir()
    sid = next(csv.reader(io.StringIO(subprocess.check_output(['whoami', '/user', '/fo', 'csv', '/nh'], encoding='utf-8'))))[1]
    subprocess.run(['icacls', str(denied), '/deny', '*'+sid+':(OI)(CI)(W)'], check=True, capture_output=True)
    try:
        assert install(denied) == 10, 'Unwritable destination must fail before extraction'
        assert not (denied/'noxtrail-desktop.exe').exists()
        results['unwritable_destination_stops_before_extraction'] = True
    finally:
        subprocess.run(['icacls', str(denied), '/remove:d', '*'+sid], check=True, capture_output=True)

    busy = work/'busy'; busy.mkdir()
    for name in ['noxtrail-desktop.exe', 'noxtrail-agent.exe']:
        (busy/name).write_bytes(b'previous application bytes')
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateFileW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
    kernel.CreateFileW.restype = ctypes.c_void_p
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel.CreateFileW(str(busy/'noxtrail-agent.exe'), 0x80000000, 0, None, 3, 0x80, None)
    assert handle != ctypes.c_void_p(-1).value
    try:
        assert install(busy) == 11, 'Busy agent must stop before either binary is replaced'
        assert (busy/'noxtrail-desktop.exe').read_bytes() == b'previous application bytes'
        assert not (busy/'uninstall-test.exe').exists()
        results['busy_agent_preserves_previous_desktop'] = True
    finally:
        kernel.CloseHandle(handle)

    readonly = work/'readonly'; readonly.mkdir()
    file = readonly/'noxtrail-desktop.exe'; file.write_bytes(b'previous desktop')
    file.chmod(stat.S_IREAD)
    try:
        assert install(readonly) == 10
        assert file.read_bytes() == b'previous desktop'
        results['readonly_binary_preserved'] = True
    finally:
        file.chmod(stat.S_IREAD | stat.S_IWRITE)
finally:
    if process.poll() is None:
        process.terminate(); process.wait(timeout=5)

(work/'result.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
print(json.dumps({'passed': results, 'artifacts': str(work)}, ensure_ascii=False))
