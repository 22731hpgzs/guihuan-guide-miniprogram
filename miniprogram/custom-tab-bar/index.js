// custom-tab-bar/index.js - 酷安风格液态玻璃自定义底栏
// 特性：
//   1. 悬浮圆角卡片（非全宽贴底，左右留 margin，圆角 32rpx）
//   2. 液态玻璃：backdrop-filter 高斯模糊 + 半透明白底 + 顶部内高光 + 柔和外投影
//   3. 三档透明度（high/mid/low）：越高越透越模糊
//   4. 安卓降级：去 backdrop-filter，半透明底 + 高光边框 + 投影，确保 UI 不崩
//   5. 用户可开关（storage.getGlassTabbar）；关闭时恢复原生 tabBar 样式（全宽贴底纯白实底）
//   6. 适配 iPhone 底部安全区（小白条手势条不遮挡）
//   7. 选中态指示器：底部小白条，选中态放大变紫
//   8. 图标底座：白色圆底承托，告别实心黑圆圈浮空问题
//   9. selected 由各 tab 页 onShow 经 setSelected() 注入；点击 wx.switchTab
var storage = require('../utils/storage.js')

var TAB_LIST = [
  { pagePath: '/pages/index/index', text: '首页', icon: 'home', activeIcon: 'home_active' },
  { pagePath: '/pages/role/index', text: '角色', icon: 'role', activeIcon: 'role_active' },
  { pagePath: '/pages/guide/index', text: '攻略', icon: 'guide', activeIcon: 'guide_active' },
  { pagePath: '/pages/wiki/index', text: 'Wiki', icon: 'wiki', activeIcon: 'wiki_active' },
  { pagePath: '/pages/mine/index', text: '我的', icon: 'mine', activeIcon: 'mine_active' }
]

Component({
  data: {
    selected: 0,
    list: TAB_LIST,
    glassOn: false,
    level: 'mid',
    isAndroid: false,
    safeBottom: 0,
    // 跳转进行中的 tab 下标（-1 = 无）：驱动加载态视觉反馈
    switching: -1
  },

  lifetimes: {
    attached() {
      this.refreshSettings()
      this.computeSafeBottom()
    }
  },

  methods: {
    // 读取用户设置（开关 + 档位）
    refreshSettings() {
      this.setData({
        glassOn: storage.getGlassTabbar(),
        level: storage.getGlassLevel()
      })
    },

    // 计算底部安全区高度（小白条 / Home Indicator）
    computeSafeBottom() {
      try {
        var app = getApp()
        var info = (app && app.globalData && app.globalData.systemInfo) || {}
        var platform = info.platform || ''
        if (!platform && wx.getDeviceInfo) {
          platform = (wx.getDeviceInfo() || {}).platform || ''
        }

        // 底部安全区高度：优先用 safeArea 计算
        var safeBottom = 0
        if (info.safeArea && info.screenHeight) {
          safeBottom = Math.max(0, info.screenHeight - info.safeArea.bottom)
        }
        // 兜底：直接用 getWindowInfo
        if (!safeBottom && wx.getWindowInfo) {
          var win = wx.getWindowInfo()
          if (win.safeArea && win.screenHeight) {
            safeBottom = Math.max(0, win.screenHeight - win.safeArea.bottom)
          }
        }
        // 兜底：旧版 getSystemInfoSync
        if (!safeBottom && wx.getSystemInfoSync) {
          var sys = wx.getSystemInfoSync()
          if (sys.safeArea && sys.screenHeight) {
            safeBottom = Math.max(0, sys.screenHeight - sys.safeArea.bottom)
          }
        }
        // iPhone X 及以上默认 34px（如果以上都未获取到）
        if (!safeBottom && /ios/i.test(platform) && sys && sys.model && /iPhone X|iPhone 1[1-6]|iPhone\s+\d+\s+Pro/.test(sys.model)) {
          safeBottom = 34
        }

        this.setData({
          isAndroid: /android/i.test(platform),
          safeBottom: safeBottom
        })
      } catch (e) {}
    },

    // 页面 onShow 注入当前选中项（含返回/前进到该 tab 页的情况）
    // 同时清除加载态：目标页面已显示，说明跳转完成
    setSelected(index) {
      if (typeof index !== 'number') return
      this.refreshSettings()
      if (this.data.selected !== index || this.data.switching !== -1) {
        this.setData({ selected: index, switching: -1 })
      }
    },

    // 点击交互（优化版）：
    //   1. 立即高亮目标项（不等页面 onShow），跳转零延迟感
    //   2. _switching 锁 + 300ms 冷却：防快速连点重复跳转/重复请求
    //   3. 跳转失败自动回弹原高亮，保证路由与选中态始终一致
    //   4. 跳转进行中目标项半透明加载反馈（switching 类）
    onTap(e) {
      var idx = Number(e.currentTarget.dataset.index)
      var item = TAB_LIST[idx]
      if (!item || idx === this.data.selected) return

      // 防抖：跳转进行中，或冷却期内（双保险，防 complete 未回调时粘锁）
      var now = Date.now()
      if (this._switching) return
      if (this._lastTap && now - this._lastTap < 300) return

      this._switching = true
      this._lastTap = now
      var prev = this.data.selected

      // 立即切换选中态 + 标记加载项
      this.setData({ selected: idx, switching: idx })

      var self = this
      wx.switchTab({
        url: item.pagePath,
        fail: function () {
          // 跳转失败：回弹原选中态，清除加载标记
          self.setData({ selected: prev, switching: -1 })
        },
        complete: function () {
          self._switching = false
          // 兜底清除加载态（正常由目标页 onShow → setSelected 清除）
          setTimeout(function () {
            if (self.data.switching === idx) {
              self.setData({ switching: -1 })
            }
          }, 600)
        }
      })
      this.triggerEvent('change', { index: idx, pagePath: item.pagePath })
    }
  }
})
