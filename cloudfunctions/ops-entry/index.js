/**
 * 归环运营后台 · 统一公开入口（无需分享码）
 *
 * 背景：WorkBuddy 发布的应用是「分享型」，访问 /?sharecode=XXX 时平台才下发
 * __wb_rsc 会话 cookie（30 天），没有该 cookie 的设备直接输域名会得到
 * 403「链接不完整」。这就是「只有一台电脑能打开」的原因。
 *
 * 本函数挂在 CloudBase HTTP 网关的根路径 / 与 /ops，返回一个 302：
 * 浏览器自动携带完整分享链接访问平台，由平台完成授权并进入后台。
 * 用户只需记住一个不带任何参数的公开网址，无需记忆/输入分享码。
 *
 * 注意：最终页面仍在 WorkBuddy 预留域名下，因此云服务审计同步（精确 Origin
 * 校验）保持可用，不会出现跨域降级。若以后重新发布生成了新的 sharecode，
 * 只需同步更新下面的 TARGET 并重新部署本函数。
 */
const TARGET = 'https://guihuan-ops.app.workbuddy.host/?sharecode=N4UWASRPP3'

exports.main = async () => {
  return {
    statusCode: 302,
    headers: {
      'Location': TARGET,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache',
      'Referrer-Policy': 'no-referrer'
    },
    body: ''
  }
}
