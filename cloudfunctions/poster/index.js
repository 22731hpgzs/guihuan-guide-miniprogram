/**
 * 云函数：poster
 * 功能：服务端绘制液态玻璃风格分享海报
 * 归环攻略组小程序
 *
 * 技术方案：
 * - Node.js 16+ 运行环境
 * - 使用 canvas（node-canvas）npm 包绘制，canvas.createCanvas 创建画布
 * - 完整流程：接收内容ID → 调用 wxacode.getUnlimited 获取小程序码
 *   → 下载原画底图 → 绘制液态玻璃文字图层+流光边框小程序码
 *   → toBuffer('image/webp') 输出 → 上传云存储CDN → 返回临时URL
 *
 * 【部署注意】
 * 微信/QQ云函数容器无root权限，无法apt-get安装Cairo/Pango等系统依赖。
 * 方案A（推荐）：替换为 canvas-wasm（WebAssembly实现，npm install即可，无系统依赖）
 *   将 require('canvas') 替换为 require('canvas-wasm')，API基本兼容
 * 方案B：线下用Photoshop/Python PIL生成底图素材，云函数仅做图片拼接
 *
 * 海报结构：全屏游戏原画底层 → 中部液态玻璃文字面板 → 底部流光边框小程序码
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 尝试加载canvas，失败时使用降级方案
let createCanvas, Image
try {
  // 优先使用canvas-wasm（无系统依赖）
  const canvasLib = require('canvas-wasm')
  createCanvas = canvasLib.createCanvas
  Image = canvasLib.Image
} catch (e) {
  try {
    // 降级使用node-canvas（需系统依赖）
    const canvasLib = require('canvas')
    createCanvas = canvasLib.createCanvas
    Image = canvasLib.Image
  } catch (e2) {
    console.warn('[poster] canvas库未安装，将使用纯色兜底底图')
  }
}

const db = cloud.database()
const https = require('https')
const http = require('http')

// 海报尺寸 9:16
const POSTER_WIDTH = 750
const POSTER_HEIGHT = 1334

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()

  try {
    const { type, contentId, title, subtitle, coverImage, scene, page } = event

    if (!createCanvas) {
      return { code: 500, msg: '海报渲染库未安装，请联系管理员' }
    }

    // 1. 获取小程序码Buffer
    let qrCodeBuffer = null
    try {
      const qrResult = await cloud.openapi.wxacode.getUnlimited({
        scene: scene || `${type}_${contentId}`,
        page: page || 'pages/index/index',
        width: 280,
        autoColor: false,
        lineColor: { r: 123, g: 211, b: 255 },
        isHyaline: true
      })
      qrCodeBuffer = qrResult.buffer
    } catch (qrErr) {
      console.warn('[poster] 小程序码获取失败', qrErr)
      // 小程序码失败不阻断，绘制占位文字
    }

    // 2. 下载原画底图
    let coverImg = null
    if (coverImage) {
      try {
        coverImg = await downloadImage(coverImage)
      } catch (imgErr) {
        console.warn('[poster] 底图下载失败，使用备用底图', imgErr)
      }
    }

    // 3. 绘制海报
    const canvas = createCanvas(POSTER_WIDTH, POSTER_HEIGHT)
    const ctx = canvas.getContext('2d')

    // 3.1 绘制背景
    if (coverImg) {
      ctx.drawImage(coverImg, 0, 0, POSTER_WIDTH, POSTER_HEIGHT)
      // 底部渐变遮罩
      const gradient = ctx.createLinearGradient(0, POSTER_HEIGHT * 0.4, 0, POSTER_HEIGHT)
      gradient.addColorStop(0, 'rgba(14,16,24,0.3)')
      gradient.addColorStop(0.5, 'rgba(14,16,24,0.85)')
      gradient.addColorStop(1, '#0E1018')
      ctx.fillStyle = gradient
      ctx.fillRect(0, POSTER_HEIGHT * 0.4, POSTER_WIDTH, POSTER_HEIGHT * 0.6)
    } else {
      // 第一级兜底：纯色液态玻璃备用底图
      const bgGradient = ctx.createLinearGradient(0, 0, POSTER_WIDTH, POSTER_HEIGHT)
      bgGradient.addColorStop(0, '#0E1018')
      bgGradient.addColorStop(1, '#141625')
      ctx.fillStyle = bgGradient
      ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT)
      // 装饰性冰蓝流光
      ctx.strokeStyle = 'rgba(123,211,255,0.15)'
      ctx.lineWidth = 2
      for (let i = 0; i < 5; i++) {
        ctx.beginPath()
        ctx.moveTo(0, 200 + i * 200)
        ctx.lineTo(POSTER_WIDTH, 150 + i * 200)
        ctx.stroke()
      }
    }

    // 3.2 绘制中部液态玻璃文字面板
    const panelX = 60
    const panelY = POSTER_HEIGHT - 500
    const panelW = POSTER_WIDTH - 120
    const panelH = 280

    // 玻璃面板背景
    ctx.fillStyle = 'rgba(255,255,255,0.08)'
    roundRect(ctx, panelX, panelY, panelW, panelH, 24)
    ctx.fill()
    // 玻璃边框
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'
    ctx.lineWidth = 2
    roundRect(ctx, panelX, panelY, panelW, panelH, 24)
    ctx.stroke()
    // 顶部流光细线
    const lineGradient = ctx.createLinearGradient(panelX, panelY, panelX + panelW, panelY)
    lineGradient.addColorStop(0, 'transparent')
    lineGradient.addColorStop(0.5, 'rgba(123,211,255,0.5)')
    lineGradient.addColorStop(1, 'transparent')
    ctx.strokeStyle = lineGradient
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(panelX + 20, panelY + 1)
    ctx.lineTo(panelX + panelW - 20, panelY + 1)
    ctx.stroke()

    // 标题文字
    ctx.fillStyle = '#F7F9FF'
    ctx.font = 'bold 44px sans-serif'
    ctx.textAlign = 'left'
    wrapText(ctx, title || '归环攻略组', panelX + 40, panelY + 80, panelW - 80, 56)

    // 副标题
    if (subtitle) {
      ctx.fillStyle = '#B8C2D8'
      ctx.font = '26px sans-serif'
      wrapText(ctx, subtitle, panelX + 40, panelY + 180, panelW - 80, 36)
    }

    // 类型标签
    ctx.fillStyle = 'rgba(123,211,255,0.15)'
    roundRect(ctx, panelX + 40, panelY + panelH - 70, 160, 44, 22)
    ctx.fill()
    ctx.fillStyle = '#7BD3FF'
    ctx.font = '22px sans-serif'
    ctx.fillText('归环攻略组', panelX + 60, panelY + panelH - 40)

    // 3.3 绘制底部小程序码（流光边框区域）
    const qrSize = 180
    const qrX = (POSTER_WIDTH - qrSize) / 2
    const qrY = POSTER_HEIGHT - 200

    if (qrCodeBuffer) {
      // 流光边框
      ctx.strokeStyle = 'rgba(123,211,255,0.4)'
      ctx.lineWidth = 3
      roundRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 16)
      ctx.stroke()
      // 小程序码
      const qrImg = new Image()
      qrImg.src = qrCodeBuffer
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize)
    } else {
      // 第二级兜底：小程序码失败绘制占位文字
      ctx.fillStyle = 'rgba(255,255,255,0.08)'
      roundRect(ctx, qrX, qrY, qrSize, qrSize, 12)
      ctx.fill()
      ctx.fillStyle = '#6E7A94'
      ctx.font = '20px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('扫码关注', POSTER_WIDTH / 2, qrY + qrSize / 2)
    }

    // 底部版权小字
    ctx.fillStyle = 'rgba(110,122,148,0.7)'
    ctx.font = '18px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('素材版权归《归环》官方所有 · 仅玩家交流非商用', POSTER_WIDTH / 2, POSTER_HEIGHT - 30)

    // 4. 输出WebP并上传云存储
    let buffer
    try {
      buffer = canvas.toBuffer('image/webp', { quality: 0.85 })
    } catch (webpErr) {
      // WebP不支持时降级PNG
      console.warn('[poster] WebP输出失败，降级PNG', webpErr)
      buffer = canvas.toBuffer('image/png')
    }

    const cloudPath = `posters/${type || 'share'}/${contentId || Date.now()}_${Date.now()}.webp`
    const uploadRes = await cloud.uploadFile({
      cloudPath,
      fileContent: buffer
    })

    // 5. 获取临时访问URL
    const tempUrlRes = await cloud.getTempFileURL({
      fileList: [uploadRes.fileID]
    })
    const tempFileURL = tempUrlRes.fileList[0].tempFileURL

    return {
      code: 0,
      msg: '海报生成成功',
      data: {
        url: tempFileURL,
        fileId: uploadRes.fileID
      }
    }
  } catch (err) {
    console.error('[poster] 海报生成失败', err)
    // 第三级兜底：返回错误码，前端展示静态占位海报
    return { code: 500, msg: '海报生成失败', error: err.message }
  }
}

/**
 * 下载图片为Image对象
 */
function downloadImage(url) {
  return new Promise((resolve, reject) => {
    if (!url) return reject(new Error('url为空'))
    const client = url.startsWith('https') ? https : http
    client.get(url, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        downloadImage(res.headers.location).then(resolve).catch(reject)
        return
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode}`))
      }
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        try {
          const buffer = Buffer.concat(chunks)
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = (e) => reject(new Error('图片解码失败'))
          img.src = buffer
        } catch (e) {
          reject(e)
        }
      })
    }).on('error', reject)
  })
}

/**
 * 绘制圆角矩形路径
 */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/**
 * 文字自动换行
 */
function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const chars = text.split('')
  let line = ''
  let currentY = y
  for (let i = 0; i < chars.length; i++) {
    const testLine = line + chars[i]
    const metrics = ctx.measureText(testLine)
    if (metrics.width > maxWidth && i > 0) {
      ctx.fillText(line, x, currentY)
      line = chars[i]
      currentY += lineHeight
    } else {
      line = testLine
    }
  }
  ctx.fillText(line, x, currentY)
}
