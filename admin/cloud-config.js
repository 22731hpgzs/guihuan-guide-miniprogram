/**
 * WorkBuddy 云服务公开配置
 *
 * 来源：workbuddy_cloud_service(action=activate) 返回的 publicConfig。
 * 这些值是可公开下发的：publishableKey 只标识应用、本身不带任何权限，
 * 服务端对每个请求做精确 Origin 校验。禁止在此写入任何长期密钥或管理员凭证。
 *
 * 应用：归环运营后台  wbapp_03D4EZQ52U4Ihm8CEgO1gi
 * 表：  public.ops_audit_log（RLS：anon/authenticated 可 SELECT + INSERT，不可改删）
 */
window.CLOUD_PUBLIC_CONFIG = {
  endpoint: 'https://guihuan-ops.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_03D4EZQ52U4Ihm8CEgO1gi_PjiAJFzQHpDXZ3OJrJdv8tSE8VgJqcO3'
};
