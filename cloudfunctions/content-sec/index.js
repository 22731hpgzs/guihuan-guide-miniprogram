/**
 * 云函数：content-sec
 * 功能：调用微信/QQ官方内容安全校验，拦截未公开测试关键词
 * 归环攻略组小程序
 *
 * msgSecCheck - 文字内容安全检测
 * imgSecCheck - 图片内容安全检测
 * 额外检查：未公开测试内容关键词（NDA保密拦截）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 本地基础保密关键词（完整词库由云端config集合管理，运营可在线增删）
const LOCAL_SPOILER_KEYWORDS = [
  // 测试期常见未公开内容关键词，公测后由云端词库覆盖
  '内测泄露', '未公开剧情', '测试服爆料'
]

exports.main = async (event, context) => {
  try {
    // 文字安全检测
    if (event.action === 'msgSecCheck') {
      const content = (event.content || '').trim()
      if (!content) return { code: 0, data: { pass: true, msg: '' } }

      // 1. 先检查未公开测试关键词
      const keywordHit = await checkSpoilerKeywords(content)
      if (keywordHit.hit) {
        return {
          code: 0,
          data: {
            pass: false,
            msg: `内容包含未公开测试信息「${keywordHit.word}」，禁止发布`
          }
        }
      }

      // 2. 调用微信内容安全API
      try {
        const result = await cloud.openapi.security.msgSecCheck({
          content: content,
          version: 2,
          scene: event.scene === 'submit' ? 1 : 4 // 1=资料, 4=评论
        })
        if (result.errCode === 0 || result.errCode === '0') {
          return { code: 0, data: { pass: true, msg: '' } }
        }
        return {
          code: 0,
          data: { pass: false, msg: '内容包含违规信息，请修改后重试' }
        }
      } catch (apiErr) {
        // API调用失败时记录日志，默认放行避免阻断正常使用
        console.error('[content-sec] msgSecCheck API错误', apiErr)
        return { code: 0, data: { pass: true, msg: '' } }
      }
    }

    // 图片安全检测
    if (event.action === 'imgSecCheck') {
      const fileId = event.fileId
      if (!fileId) return { code: 0, data: { pass: true, msg: '' } }

      try {
        // 下载图片到临时文件
        const fileRes = await cloud.downloadFile({ fileID: fileId })
        const buffer = fileRes.fileContent

        // 调用图片安全检测
        const result = await cloud.openapi.security.imgSecCheck({
          media: {
            contentType: 'image/png',
            value: buffer
          }
        })
        if (result.errCode === 0 || result.errCode === '0') {
          return { code: 0, data: { pass: true, msg: '' } }
        }
        return {
          code: 0,
          data: { pass: false, msg: '图片包含违规内容' }
        }
      } catch (apiErr) {
        console.error('[content-sec] imgSecCheck API错误', apiErr)
        // 图片下载或检测失败，默认放行
        return { code: 0, data: { pass: true, msg: '' } }
      }
    }

    return { code: 400, msg: '未知操作' }
  } catch (err) {
    console.error('[content-sec] 错误', err)
    return { code: 500, msg: '安全检测服务异常', error: err.message }
  }
}

/**
 * 检查未公开测试关键词
 * 合并本地词库与云端config词库
 */
async function checkSpoilerKeywords(content) {
  let keywords = [...LOCAL_SPOILER_KEYWORDS]
  try {
    const configRes = await db.collection('config').limit(1).get()
    if (configRes.data.length > 0 && Array.isArray(configRes.data[0].spoilerKeywords)) {
      keywords = configRes.data[0].spoilerKeywords
    }
  } catch (e) { /* 使用本地词库 */ }

  const lowerContent = content.toLowerCase()
  for (const word of keywords) {
    if (word && lowerContent.includes(word.toLowerCase())) {
      return { hit: true, word }
    }
  }
  return { hit: false, word: '' }
}
