// pages/agreement/privacy/index.js - 隐私政策（无登录版，文本与小程序实际功能严格一致）
const storage = require('../../../utils/storage.js')

Page({
  data: {
    // 曾拒绝过隐私政策的用户展示"补点同意"按钮（恢复反馈功能）
    showAgreeBar: false
  },

  onShow() {
    this.setData({
      showAgreeBar: storage.getPrivacyStatus() === 'rejected'
    })
  },

  // 阅读后重新同意：解锁反馈功能
  onAgree() {
    storage.setPrivacyAgreed()
    wx.showToast({ title: '已同意，反馈功能已恢复', icon: 'success' })
    this.setData({ showAgreeBar: false })
  },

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
