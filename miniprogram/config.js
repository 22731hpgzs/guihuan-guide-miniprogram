/**
 * Runtime asset delivery configuration.
 *
 * - 'local' (default in upstream): loads tiles and icons straight from bundled
 *   subpackages. Kept as a fallback only — on real devices WeChat does NOT decode
 *   WebP from the code package (`<image webp>` resolves network resources only,
 *   and `canvas.createImage()` fails on bundled WebP), so the map renders as a
 *   wireframe with empty icon discs.
 * - 'cloud': reads the same WebP files from CloudBase storage via `cloud://`
 *   fileIDs. WXML <image> resolves fileIDs natively; the Canvas loader batches
 *   `wx.cloud.getTempFileURL` calls. No downloadFile allowlist is needed.
 * - 'cdn': loads tiles and icons from `assetBaseUrl` generated with
 *   `python -I -X utf8 tools/sync_assets.py --cdn-out dist_cdn`.
 *   Remember to add the HTTPS domain to downloadFile / image allowlists in WeChat MP admin.
 */
module.exports = {
  assetMode: 'cloud',
  assetBaseUrl: '',
  cloudFilePrefix: 'cloud://cloud1-d0g9a165t9da7d7c9.636c-cloud1-d0g9a165t9da7d7c9-1473310713/map-assets',
  storagePrefix: 'gh-map:v1:',
  defaultCollapsedGroups: ['plant', 'mineral', 'monster', 'fauna', 'people'],
};
