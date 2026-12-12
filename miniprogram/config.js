/**
 * Runtime asset delivery configuration.
 *
 * - 'local' (default): loads tiles and icons straight from bundled subpackages,
 *   requiring no backend domain or ICP filing (total ~5.1 MiB, every subpackage < 2 MiB).
 * - 'cdn': loads tiles and icons from `assetBaseUrl` generated with
 *   `python -I -X utf8 tools/sync_assets.py --cdn-out dist_cdn`.
 *   Remember to add the HTTPS domain to downloadFile / image allowlists in WeChat MP admin.
 */
module.exports = {
  assetMode: 'local',
  assetBaseUrl: '',
  storagePrefix: 'gh-map:v1:',
  defaultCollapsedGroups: ['plant', 'mineral', 'monster', 'fauna', 'people'],
};
