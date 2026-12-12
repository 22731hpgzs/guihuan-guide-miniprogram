#!/usr/bin/env python3
"""Sync built map data, tiles, and icons into the WeChat Mini Program layout.

Keeps every package safely below WeChat's 2 MiB single-package ceiling:
  - Main package (assets/): core map/panel/reward/badge/boss icons + z0..z2 overview tiles
  - pkg-data/data/:         CommonJS bundles (core.js, points.js, texts.js)
  - pkg-laurelia/tiles/:    high-resolution z3..z4 tiles for 洛伦
  - pkg-crossphere/tiles/:  high-resolution z3..z4 tiles for 环域
  - pkg-heads/icons/:       NPC portrait icons displayed only inside the detail drawer

Usage:
  python -I -X utf8 tools/sync_assets.py
  python -I -X utf8 tools/sync_assets.py --cdn-out dist_cdn
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

MP_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SRC = MP_ROOT.parent / 'guihuan_v2.0' / 'interactive_map'
MAIN_MAX_ZOOM = 2
PACKAGE_LIMIT_BYTES = 2 * 1024 * 1024  # 2 MiB WeChat single-package hard limit
JS_PREFIX = 'window.GH_MAP = '


def load_source_payload(src_root: Path) -> dict:
    js_path = src_root / 'data' / 'map-data.js'
    if not js_path.exists():
        raise FileNotFoundError(f'Missing source data file: {js_path}')
    raw = js_path.read_text(encoding='utf-8').strip()
    if not raw.startswith(JS_PREFIX):
        raise ValueError(f'Unexpected header in {js_path}; expected {JS_PREFIX!r}')
    body = raw[len(JS_PREFIX):].rstrip(';')
    return json.loads(body)


def reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)


def write_cjs(path: Path, value: object) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = 'module.exports=' + json.dumps(value, ensure_ascii=False, separators=(',', ':')) + ';\n'
    data = text.encode('utf-8')
    path.write_bytes(data)
    return len(data)


def ensure_stub_page(pkg_root: Path, title: str) -> None:
    stub = pkg_root / 'pages' / 'stub'
    stub.mkdir(parents=True, exist_ok=True)
    (stub / 'index.js').write_text('Page({});\n', encoding='utf-8')
    (stub / 'index.json').write_text(
        json.dumps({'navigationBarTitleText': title}, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    (stub / 'index.wxml').write_text('<view class="stub"></view>\n', encoding='utf-8')
    (stub / 'index.wxss').write_text('.stub{width:100%;height:100vh;background:#181f1c;}\n', encoding='utf-8')


def collect_core_icons(payload: dict) -> set[str]:
    """Icons required immediately on map render, filter panels, badges, and rewards."""
    cats = {c['key']: c for c in payload['categories']}
    core: set[str] = set()
    for c in payload['categories']:
        if c.get('icon'):
            core.add(Path(c['icon']).name)
    for m in payload['maps']:
        for b in m.get('badges', []):
            if b.get('icon'):
                core.add(Path(b['icon']).name)
    for p in payload['points']:
        if p.get('ic'):
            core.add(Path(p['ic']).name)
        cat = cats.get(p['c']) or {}
        if p.get('head') and cat.get('style') == 'frame':
            core.add(Path(p['head']).name)
        for rw in p.get('rw') or []:
            if len(rw) >= 3 and rw[2]:
                core.add(Path(rw[2]).name)
    return core


def remap_icon_path(rel: str | None, core_icons: set[str]) -> str | None:
    if not rel:
        return rel
    name = Path(rel).name
    prefix = 'assets/icons/' if name in core_icons else 'pkg-heads/icons/'
    return prefix + name


def dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    return sum(p.stat().st_size for p in path.rglob('*') if p.is_file())


def sync(src_root: Path, cdn_out: Path | None) -> None:
    payload = load_source_payload(src_root)
    core_icons = collect_core_icons(payload)
    src_icons = src_root / 'icons'
    src_tiles = src_root / 'tiles'

    main_icons_dir = MP_ROOT / 'assets' / 'icons'
    head_icons_dir = MP_ROOT / 'pkg-heads' / 'icons'
    main_tiles_dir = MP_ROOT / 'assets' / 'tiles'
    reset_dir(main_icons_dir)
    reset_dir(head_icons_dir)
    reset_dir(main_tiles_dir)

    copied_core = 0
    copied_heads = 0
    all_referenced: set[str] = set(core_icons)
    for p in payload['points']:
        if p.get('head'):
            all_referenced.add(Path(p['head']).name)

    missing_icons = []
    for name in sorted(all_referenced):
        src = src_icons / name
        if not src.exists():
            missing_icons.append(name)
            continue
        dst_dir = main_icons_dir if name in core_icons else head_icons_dir
        shutil.copy2(src, dst_dir / name)
        if name in core_icons:
            copied_core += 1
        else:
            copied_heads += 1
    if missing_icons:
        raise FileNotFoundError(f'Missing {len(missing_icons)} icon files: {missing_icons[:10]}')

    # Copy overview tiles (z0..MAIN_MAX_ZOOM) into the main package and detail tiles into per-map subpackages.
    tile_counts = {}
    for m in payload['maps']:
        key = m['key']
        sub_pkg = MP_ROOT / f'pkg-{key}'
        sub_tiles_dir = sub_pkg / 'tiles' / key
        reset_dir(sub_tiles_dir)
        ensure_stub_page(sub_pkg, m['name'])
        main_n = 0
        sub_n = 0
        map_src = src_tiles / key
        if not map_src.exists():
            raise FileNotFoundError(f'Missing tile directory: {map_src}')
        for z_dir in sorted(map_src.iterdir()):
            if not z_dir.is_dir() or not z_dir.name.isdigit():
                continue
            z = int(z_dir.name)
            dst_z = (main_tiles_dir / key / str(z)) if z <= MAIN_MAX_ZOOM else (sub_tiles_dir / str(z))
            dst_z.mkdir(parents=True, exist_ok=True)
            for tile in z_dir.glob('*.webp'):
                shutil.copy2(tile, dst_z / tile.name)
                if z <= MAIN_MAX_ZOOM:
                    main_n += 1
                else:
                    sub_n += 1
        tile_counts[key] = {'main': main_n, 'sub': sub_n}

    ensure_stub_page(MP_ROOT / 'pkg-heads', '人物头像资源')
    ensure_stub_page(MP_ROOT / 'pkg-data', '地图数据资源')

    # Rewrite logical asset paths for local subpackage resolution (utils/assets.js strips prefixes in CDN mode).
    for c in payload['categories']:
        if c.get('icon'):
            c['icon'] = remap_icon_path(c['icon'], core_icons)
    for m in payload['maps']:
        m['mainMaxZoom'] = MAIN_MAX_ZOOM
        for b in m.get('badges', []):
            if b.get('icon'):
                b['icon'] = remap_icon_path(b['icon'], core_icons)
    for p in payload['points']:
        if p.get('ic'):
            p['ic'] = remap_icon_path(p['ic'], core_icons)
        if p.get('head'):
            p['head'] = remap_icon_path(p['head'], core_icons)
        if p.get('rw'):
            p['rw'] = [
                [name, count, remap_icon_path(icon, core_icons) if icon else None]
                for name, count, icon in p['rw']
            ]

    data_dir = MP_ROOT / 'pkg-data' / 'data'
    reset_dir(data_dir)
    core_payload = {
        'meta': payload['meta'],
        'maps': payload['maps'],
        'groups': payload['groups'],
        'categories': payload['categories'],
        'paths': payload['paths'],
        'circles': payload['circles'],
        'landplots': payload['landplots'],
        'hubs': payload['hubs'],
    }
    b_core = write_cjs(data_dir / 'core.js', core_payload)
    b_points = write_cjs(data_dir / 'points.js', payload['points'])
    b_texts = write_cjs(data_dir / 'texts.js', payload['texts'])

    if cdn_out is not None:
        cdn_dir = cdn_out if cdn_out.is_absolute() else (MP_ROOT / cdn_out)
        reset_dir(cdn_dir / 'icons')
        reset_dir(cdn_dir / 'tiles')
        for name in sorted(all_referenced):
            shutil.copy2(src_icons / name, cdn_dir / 'icons' / name)
        for m in payload['maps']:
            shutil.copytree(src_tiles / m['key'], cdn_dir / 'tiles' / m['key'])

    # Report and enforce per-package size ceiling.
    sub_names = ['pkg-data', 'pkg-heads', *(f"pkg-{m['key']}" for m in payload['maps'])]
    excluded_top = set(sub_names) | {'tools', 'dist_cdn', '.git', 'node_modules'}
    main_bytes = 0
    for item in MP_ROOT.iterdir():
        if item.name in excluded_top:
            continue
        main_bytes += dir_size(item) if item.is_dir() else item.stat().st_size

    sizes = {'main': main_bytes, **{name: dir_size(MP_ROOT / name) for name in sub_names}}
    summary = {
        'source': str(src_root),
        'icons': {'main': copied_core, 'pkgHeads': copied_heads},
        'tiles': tile_counts,
        'dataBytes': {'core': b_core, 'points': b_points, 'texts': b_texts},
        'packageKiB': {k: round(v / 1024, 1) for k, v in sizes.items()},
        'totalMiB': round(sum(sizes.values()) / (1024 * 1024), 2),
        'limitKiB': PACKAGE_LIMIT_BYTES // 1024,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))

    over = [f'{k} ({v / 1024:.1f} KiB)' for k, v in sizes.items() if v > PACKAGE_LIMIT_BYTES]
    if over:
        raise RuntimeError('Package(s) exceed WeChat 2 MiB limit: ' + ', '.join(over))


def main() -> None:
    parser = argparse.ArgumentParser(description='Package GuiHuan interactive map assets for WeChat Mini Program.')
    parser.add_argument('--src', type=Path, default=DEFAULT_SRC, help='Path to built interactive_map directory.')
    parser.add_argument('--cdn-out', type=Path, default=None, help='Optional output folder for static CDN hosting.')
    args = parser.parse_args()
    sync(args.src.resolve(), args.cdn_out)


if __name__ == '__main__':
    main()
