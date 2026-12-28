# -*- mode: python ; coding: utf-8 -*-
# The installed Windows app: desktop.py, which runs windows.py against a
# server somewhere else. A folder, not one file: it starts faster, and antivirus
# programs distrust a file that unpacks itself. Built by .github/workflows/
# windows-app.yml; by hand, from the repo root:
#   pyinstaller --noconfirm deploy/windows/client.spec
import os
import sys
from PyInstaller.utils.hooks import collect_data_files

ROOT = os.path.abspath(os.path.join(SPECPATH, '..', '..'))

a = Analysis(
    [os.path.join(ROOT, 'desktop.py')],
    pathex=[ROOT],
    datas=[(os.path.join(ROOT, 'templates'), 'templates'),
           (os.path.join(ROOT, 'static'), 'static')] + collect_data_files('tzdata'),
    # app is run by name (desktop.open_app). The rest of Python comes along
    # because the windows' code is newer than the installer (window_code.py), and
    # may use a part of it that this version did not.
    hiddenimports=['app', 'capture_window'] + [m for m in sorted(sys.stdlib_module_names) if m not in (
        'antigravity', 'this', 'idlelib', 'lib2to3', 'tkinter', '_tkinter', 'turtle', 'turtledemo')],
    excludes=['anthropic', 'gspread', 'google', 'tkinter'],
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name='STAY',
    icon=[os.path.join(ROOT, 'assets', 'icon.ico')],
    upx=False,
    # The windowed bootloader proved unreliable (stay.spec), so
    # it is a console program whose console is put away at once.
    console=True,
    hide_console='hide-early',
)
COLLECT(exe, a.binaries, a.datas, upx=False, name='STAY')
