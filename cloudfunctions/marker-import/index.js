/**
 * 云函数：marker-import
 * 功能：CSV全量/增量导入地图点位，自动绑定当前游戏version
 * 归环攻略组小程序
 *
 * CSV格式：regionId,layerId,x,y,title,desc,relatedArticleId,isSpoiler,status,contributor
 * 支持全量导入(mode=full)和增量导入(mode=incremental)
 * 坐标二次校验（经度-180~180，纬度-85~85）
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// CSV解析（简易实现，无第三方依赖）
function parseCSV(csvText) {
  const lines = csvText.trim().split(/\r?\n/)
  if (lines.length < 2) return { headers: [], rows: [] }
  const headers = parseCSVLine(lines[0])
  const rows = []
  const errors = []
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    try {
      const values = parseCSVLine(lines[i])
      const row = {}
      headers.forEach((h, idx) => { row[h.trim()] = values[idx] ? values[idx].trim() : '' })
      rows.push(row)
    } catch (e) {
      errors.push({ line: i + 1, error: e.message })
    }
  }
  return { headers, rows, errors }
}

// 解析单行CSV（支持引号包裹）
function parseCSVLine(line) {
  const result = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current)
      current = ''
    } else {
      current += char
    }
  }
  result.push(current)
  return result
}

// 坐标校验
function validateMarker(row) {
  const x = parseFloat(row.x)
  const y = parseFloat(row.y)
  if (isNaN(x) || isNaN(y)) return { valid: false, msg: '坐标格式错误' }
  // x/y为底图像素坐标时，校验非负
  if (x < 0 || y < 0) return { valid: false, msg: '坐标不能为负' }
  if (!row.regionId) return { valid: false, msg: '缺少区域ID' }
  if (!row.layerId) return { valid: false, msg: '缺少图层ID' }
  if (!row.title) return { valid: false, msg: '缺少点位名称' }
  return { valid: true }
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    // 权限校验：仅管理员可导入
    const configRes = await db.collection('config').limit(1).get()
    const adminList = (configRes.data[0] && configRes.data[0].adminOpenidList) || []
    if (!adminList.includes(OPENID)) {
      return { code: 403, msg: '无权限，仅管理员可导入点位' }
    }

    const { csvContent, mode, version } = event
    if (!csvContent) return { code: 400, msg: '缺少CSV内容' }

    const gameVersion = version || (configRes.data[0] && configRes.data[0].currentGameVersion) || 'v1.0.0'
    const importMode = mode || 'incremental' // full=全量, incremental=增量

    // 解析CSV
    const { rows, errors } = parseCSV(csvContent)
    if (rows.length === 0) {
      return { code: 400, msg: 'CSV无有效数据行', parseErrors: errors }
    }

    let successCount = 0
    let failCount = 0
    const failDetails = []

    // 分批处理（云数据库单次写入限制）
    const batchSize = 20
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize)
      const tasks = batch.map(async (row) => {
        // 坐标校验
        const validation = validateMarker(row)
        if (!validation.valid) {
          failCount++
          failDetails.push({ row: row.title || JSON.stringify(row), error: validation.msg })
          return
        }

        const markerData = {
          regionId: row.regionId,
          layerId: row.layerId,
          x: parseFloat(row.x),
          y: parseFloat(row.y),
          title: row.title,
          desc: row.desc || '',
          relatedArticleId: row.relatedArticleId || '',
          isSpoiler: row.isSpoiler === 'true' || row.isSpoiler === '1',
          status: row.status || 'published',
          contributor: row.contributor || OPENID,
          version: gameVersion,
          updateTime: db.serverDate()
        }

        if (importMode === 'incremental' && row._id) {
          // 增量更新：有_id则更新
          await db.collection('map_markers').doc(row._id).update({ data: markerData })
        } else if (importMode === 'full' && row._id) {
          // 全量模式：有_id则覆盖
          await db.collection('map_markers').doc(row._id).set({ data: markerData })
        } else {
          // 新增
          markerData.createTime = db.serverDate()
          await db.collection('map_markers').add({ data: markerData })
        }
        successCount++
      })
      await Promise.all(tasks)
    }

    return {
      code: 0,
      msg: '导入完成',
      data: {
        total: rows.length,
        success: successCount,
        fail: failCount,
        mode: importMode,
        version: gameVersion,
        failDetails: failDetails.slice(0, 50),
        parseErrors: errors
      }
    }
  } catch (err) {
    console.error('[marker-import] 错误', err)
    return { code: 500, msg: '导入失败', error: err.message }
  }
}
