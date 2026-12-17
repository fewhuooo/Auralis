from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules
import rapidocr


ROOT = Path(SPECPATH)
datas = []
rapidocr_root = Path(rapidocr.__file__).parent
for data_name in ("config.yaml", "default_models.yaml"):
    datas.append((str(rapidocr_root / data_name), "rapidocr"))

hiddenimports = [
    "onnxruntime",
    "rapidocr",
    *collect_submodules("rapidocr"),
]

a = Analysis(
    [str(ROOT / "main.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [("X utf8", None, "OPTION")],
    a.binaries,
    a.datas,
    [],
    name="auralis-ocr",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)
