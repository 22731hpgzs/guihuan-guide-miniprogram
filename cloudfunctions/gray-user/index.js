/**
 * 云函数：gray-user
 * 功能：灰度白名单用户校验
 * 归环攻略组小程序
 *
 * 安全机制：
 * - 普通前端仅能查询自身openid是否命中灰度（checkSelf）
 * - 管理员可查询全部灰度列表（getAll），需校验adminOpenidList
 * - 防止任意用户篡改绕过白名单
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 获取配置
    const configRes = await db.collection('config').limit(1).get()
    const config = configRes.data[0] || {}
    const grayUserList = config.grayUserList || []
    const adminOpenidList = config.adminOpenidList || []
    const isAdmin = adminOpenidList.includes(OPENID)

    // 查询自身灰度状态
    if (event.action === 'checkSelf' || !event.action) {
      const isGray = grayUserList.includes(OPENID)
      // 获取该用户可用的灰度功能列表
      let features = []
      if (isGray) {
        // 灰度功能开关配置，可按用户精细化控制
        const userConfig = (config.grayFeatureConfig && config.grayFeatureConfig[OPENID]) || {}
        features = Object.keys(userConfig).filter(k => userConfig[k])
        // 如果没有精细化配置，默认开放全部灰度功能
        if (features.length === 0) {
          features = ['wikiSearch', 'posterShare', 'submitModule']
        }
      }
      return {
        code: 0,
        data: { isGray, features, isAdmin }
      }
    }

    // 管理员：查询全部灰度用户列表
    if (event.action === 'getAll') {
      if (!isAdmin) return { code: 403, msg: '无权限' }
      return {
        code: 0,
        data: {
          grayUserList,
          adminOpenidList
        }
      }
    }

    // 管理员：添加灰度用户
    if (event.action === 'add') {
      if (!isAdmin) return { code: 403, msg: '无权限' }
      const { openid } = event
      if (!openid) return { code: 400, msg: '缺少openid' }
      if (!grayUserList.includes(openid)) {
        grayUserList.push(openid)
        await db.collection('config').doc(config._id).update({
          data: { grayUserList }
        })
      }
      return { code: 0, msg: '添加成功' }
    }

    // 管理员：移除灰度用户
    if (event.action === 'remove') {
      if (!isAdmin) return { code: 403, msg: '无权限' }
      const { openid } = event
      const idx = grayUserList.indexOf(openid)
      if (idx > -1) {
        grayUserList.splice(idx, 1)
        await db.collection('config').doc(config._id).update({
          data: { grayUserList }
        })
      }
      return { code: 0, msg: '移除成功' }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[gray-user] 错误', err)
    return { code: 500, msg: '服务器错误', error: err.message }
  }
}
