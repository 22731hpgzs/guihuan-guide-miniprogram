// components/nav-bar/index.js - 液态玻璃自定义导航栏（瑞幸风格）
// 特性：
//   1. 状态栏高度动态适配（wx.getWindowInfo().statusBarHeight，刘海屏/异形屏安全避让）
//   2. 与微信胶囊按钮精确对齐：navH = (胶囊top - 状态栏高) * 2 + 胶囊高
//   3. 液态玻璃质感：backdrop-filter 毛玻璃模糊提饱和 + 顶部高光 + 底部渐隐分界线
//   4. holder 属性控制是否占位：沉浸式封面页传 false，封面图从玻璃下方穿过
//   5. 右侧 slot 自动避让胶囊按钮（不申请任何权限，纯展示组件）
//   6. 返回逻辑：页面栈>1 时 navigateBack；分享/扫码直达（栈=1）时回首页
Component({
  options: { multipleSlots: true },

  properties: {
    // 标题（居中显示，超长省略）
    title: { type: String, value: '' },
    // 是否显示返回按钮（tab 页传 false）
    showBack: { type: Boolean, value: true },
    // 是否生成等高占位（沉浸式封面页传 false）
    holder: { type: Boolean, value: true }
  },

  data: {
    statusBarH: 20,
    navH: 44,
    capsuleW: 87
  },

  lifetimes: {
    attached() {
      var statusBarH = 20
      var navH = 44
      var capsuleW = 87
      try {
        var win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
        if (win && win.statusBarHeight) statusBarH = win.statusBarHeight
      } catch (e) {}
      try {
        var menu = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null
        if (menu && menu.height && menu.top >= statusBarH) {
          navH = (menu.top - statusBarH) * 2 + menu.height
          if (menu.width) capsuleW = menu.width
        }
      } catch (e) {}
      this.setData({ statusBarH: statusBarH, navH: navH, capsuleW: capsuleW })
    }
  },

  methods: {
    goBack() {
      var pages = getCurrentPages()
      if (pages.length > 1) {
        wx.navigateBack({ delta: 1 })
      } else {
        wx.switchTab({ url: '/pages/index/index' })
      }
      this.triggerEvent('back')
    }
  }
})
