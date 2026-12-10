// app.js - 归环攻略组小程序入口
// 说明：本小程序无登录体系，不调用 wx.login / getUserProfile，不获取微信昵称、头像、手机号。
// 唯一例外：用户主动订阅消息时，微信云开发会在服务端提供用于定向推送的 OpenID 标识，
// 由 feedback.saveSubscribeAuth 保存，仅用于一次性消息推送（见《隐私政策》第二条第四项）。
App({
  globalData: {
    appConfig: null,
    isGray: false,
    systemInfo: null,
    isLowDevice: false,
    // 云开发是否初始化成功（未配置环境ID时为 false，所有云调用自动降级为本地数据）
    cloudReady: false,
    // 当前游戏版本
    gameVersion: '预约阶段',
    // 云环境ID
    cloudEnvId: 'cloud1-d0g9a165t9da7d7c9',
    // 剧透开关
    spoilerEnabled: true
  },

  onLaunch() {
    // 1. 设备信息
    this.detectDevice()
    // 2. 初始化云开发
    this.initCloud()
    // 3. 读取本地设置
    this.loadLocalSettings()
    // 4. 版本更新检测
    this.checkUpdate()
    // 5. 清掉迁移前写入的旧角色缓存（含包内图片路径，已失效）
    this.clearStaleImageCache()
  },

  // 迁移到云存储后，历史版本写进 storage 的角色缓存仍指向包内图片路径，
  // 渲染层会去 __pageframe__ 找文件导致 404。这里一次性清掉，后续由云端数据重建。
  clearStaleImageCache() {
    try {
      var keys = ['characters_' + this.globalData.gameVersion, 'pvs_' + this.globalData.gameVersion]
      keys.forEach(function (k) { wx.removeStorageSync(k) })
      // 早期版本把换好的 https 临时链接写进 storage 缓存，链接过期后会整片 403，
      // 现已改为直接渲染 fileID，这份缓存不再需要，顺手清掉
      wx.removeStorageSync('__cloud_url_cache')
    } catch (e) {}
  },

  // ===== 全局异常处理 =====
  // 统一捕获未处理异常：上报埋点（匿名）+ 控制台留痕，不打扰用户
  onError(msg) {
    console.error('[全局异常]', msg)
    try {
      const util = require('./utils/util.js')
      util.track('global_error', { message: String(msg).slice(0, 200) })
    } catch (e) {}
  },

  // Promise 未捕获拒绝
  onUnhandledRejection(res) {
    // 云开发未初始化/云不可用的静默降级是预期行为，不视为异常
    const reason = res && res.reason
    if (reason && (reason.isNotInited || reason.isCloudUnavailable)) return
    console.error('[未捕获Promise拒绝]', reason)
    try {
      const util = require('./utils/util.js')
      util.track('unhandled_rejection', {
        message: String(reason && reason.message || reason).slice(0, 200)
      })
    } catch (e) {}
  },

  // 页面不存在（分享链接失效/内部跳转错误）→ 兜底回首页
  onPageNotFound(res) {
    console.warn('[页面不存在]', res && res.path)
    wx.switchTab({ url: '/pages/index/index' })
  },

  // 初始化云开发
  initCloud() {
    if (!wx.cloud) {
      console.warn('当前基础库不支持云开发，将使用本地模拟数据')
      return
    }
    // 云环境ID未配置时跳过初始化，页面自动使用mock数据
    if (!this.globalData.cloudEnvId || this.globalData.cloudEnvId === 'your-cloud-env-id') {
      console.warn('云环境ID未配置，将使用本地模拟数据。请在app.js中填写你的cloudEnvId')
      return
    }
    try {
      wx.cloud.init({
        env: this.globalData.cloudEnvId,
        traceUser: true
      })
      this.globalData.cloudReady = true
    } catch (e) {
      console.warn('云开发初始化失败，将使用本地模拟数据', e)
    }
  },

  // 设备性能检测
  detectDevice() {
    try {
      // 新版 API 拆分：getSystemInfoSync 已废弃，改用细分接口
      let benchmarkLevel = 0
      let systemInfo = {}

      // wx.getDeviceInfo：brand, model, benchmarkLevel 等
      if (wx.getDeviceInfo) {
        const deviceInfo = wx.getDeviceInfo()
        systemInfo = Object.assign(systemInfo, deviceInfo)
        benchmarkLevel = deviceInfo.benchmarkLevel || 0
      }

      // wx.getWindowInfo：pixelRatio, screenWidth, screenHeight 等
      if (wx.getWindowInfo) {
        systemInfo = Object.assign(systemInfo, wx.getWindowInfo())
      }

      // wx.getAppBaseInfo：SDK 版本、语言、主题等
      if (wx.getAppBaseInfo) {
        systemInfo = Object.assign(systemInfo, wx.getAppBaseInfo())
      }

      // 兜底：若新版 API 不存在（极旧基础库），回退到旧接口
      if (!wx.getDeviceInfo && wx.getSystemInfoSync) {
        systemInfo = wx.getSystemInfoSync()
        benchmarkLevel = systemInfo.benchmarkLevel || 0
      }

      this.globalData.systemInfo = systemInfo
      if (benchmarkLevel > 0 && benchmarkLevel <= 10) {
        this.globalData.isLowDevice = true
      }
    } catch (e) {
      console.warn('设备信息获取失败', e)
    }
  },

  // 读取本地设置
  loadLocalSettings() {
    try {
      const cfg = wx.getStorageSync('user_config')
      if (cfg) {
        if (cfg.gameVersion) this.globalData.gameVersion = cfg.gameVersion
        if (typeof cfg.spoilerEnabled === 'boolean') this.globalData.spoilerEnabled = cfg.spoilerEnabled
      }
    } catch (e) {}
  },

  // 版本更新
  checkUpdate() {
    if (!wx.getUpdateManager) return
    const um = wx.getUpdateManager()
    um.onUpdateReady(() => {
      wx.showModal({
        title: '更新提示',
        content: '新版本已准备就绪，是否重启应用？',
        confirmText: '立即重启',
        showCancel: false,
        confirmColor: '#6951FF',
        success: () => um.applyUpdate()
      })
    })
  }
  // 说明：云函数统一走 utils/util.js 的 callCloud（云未初始化时 reject，页面 catch 后降级本地数据）
})
