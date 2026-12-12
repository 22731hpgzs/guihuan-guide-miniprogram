# 归环 · 互动地图（微信小程序）

Native WeChat Mini Program port of `guihuan_v2.0/interactive_map`, built with Canvas 2D tile-pyramid rendering, pinch/pan/inertia touch physics, screen-space overlap stacking, dynamic map label collision avoidance, full-text lore search, found-state persistence (`wx.getStorageSync` under `gh-map:v1:*`), and point-level sharing deep links (`/pages/map/index?map=<key>&id=<id>`).

## Quick start

1. Open **WeChat Developer Tools** (`微信开发者工具`) and import `E:\731238\guihuan_miniprogram`.
2. Replace `"appid": "touristappid"` in `project.config.json` with your Mini Program AppID when previewing on a real device or uploading.
3. No backend server, npm build, or domain allowlist is required in the default `local` asset mode.

## Package layout (every package < 2 MiB)

| Package | Contents | Strategy |
| --- | --- | --- |
| Main package (`/`) | App & map page code, Canvas 2D engine, 88 core icons (categories, badges, boss heads, rewards), `z0`–`z2` overview tiles | Instant initial paint |
| `pkg-data` | CommonJS bundles (`core.js`, `points.js`, `texts.js`) | Preloaded on launch via `preloadRule` + `require.async` |
| `pkg-laurelia` | `z3`–`z4` high-resolution WebP tiles for 洛伦 | Preloaded on launch |
| `pkg-crossphere` | `z3`–`z4` high-resolution WebP tiles for 环域 | Loaded on demand when switching to 环域 |
| `pkg-heads` | 416 NPC portrait WebP files used only in the detail drawer | Loaded lazily on NPC inspection |

## Refresh assets after editing map data

```powershell
python -I -X utf8 E:\731238\guihuan_v2.0\interactive_map\tools\build_map.py
python -I -X utf8 E:\731238\guihuan_miniprogram\tools\sync_assets.py
```

`sync_assets.py` fails automatically if any package exceeds WeChat's 2,048 KiB ceiling.

## Optional CDN asset mode

To move tiles and icons off bundled subpackages onto HTTPS object storage:

```powershell
python -I -X utf8 E:\731238\guihuan_miniprogram\tools\sync_assets.py --cdn-out dist_cdn
```

Upload `dist_cdn/icons/` and `dist_cdn/tiles/` to your CDN, set `assetMode: 'cdn'` and `assetBaseUrl: 'https://your-cdn.example.com/guihuan-map'` in `config.js`, and configure the domain in the WeChat Mini Program admin console.
