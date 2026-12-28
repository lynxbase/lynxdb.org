"""Rebuild the downloadable brand kit from the published assets."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
brand = root / 'assets' / 'brand'
assets = sorted(p for p in brand.iterdir() if p.suffix in {'.svg', '.png', '.css'})
with ZipFile(brand / 'lynxdb-brand.zip', 'w') as archive:
    for asset in [*assets, root / 'favicon.ico']:
        # A fixed timestamp keeps the archive identical across checkouts.
        archive.writestr(ZipInfo(asset.name), asset.read_bytes(), compress_type=ZIP_DEFLATED)
