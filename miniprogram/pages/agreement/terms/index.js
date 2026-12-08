// pages/agreement/terms/index.js - 用户服务协议（无登录版，文本与小程序实际功能严格一致）
Page({
  data: {},
  goBack() {
    try {
      const pages = getCurrentPages()
      if (pages && pages.length > 1) {
        wx.navigateBack()
      } else {
        wx.switchTab({ url: '/pages/index/index' })
      }
    } catch (e) {
      wx.switchTab({ url: '/pages/index/index' })
    }
  }
})
