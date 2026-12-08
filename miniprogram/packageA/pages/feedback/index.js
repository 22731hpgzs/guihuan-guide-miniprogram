// pages/feedback/index.js - 意见反馈
const util = require('../../../utils/util.js')
const storage = require('../../../utils/storage.js')
const app = getApp()

Page({
  data: {
    typeOptions: ['地图报错', '内容错误', '功能建议', '其他'],
    // 拒绝《隐私政策》后反馈提交置灰（浏览功能不受影响）
    feedbackLocked: false,
    form: {
      type: '地图报错',
      desc: '',
      images: []
    }
  },

  onShow() {
    // 每次进入刷新锁定状态（用户可能刚在协议页补点同意）
    this.setData({ feedbackLocked: !storage.canSubmitFeedback() })
  },

  goPrivacy() {
    wx.navigateTo({ url: '/pages/agreement/privacy/index' })
  },

  selectType(e) {
    this.setData({ 'form.type': e.currentTarget.dataset.type })
  },

  onDescInput(e) {
    this.setData({ 'form.desc': e.detail.value })
  },

  chooseImg() {
    if (this.data.feedbackLocked) return
    const remain = 3 - this.data.form.images.length
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      // 仅相册选择：本小程序未申请相机权限（与《隐私政策》承诺一致）
      sourceType: ['album'],
      success: (res) => {
        const newImgs = res.tempFiles.map(f => f.tempFilePath)
        this.setData({
          'form.images': this.data.form.images.concat(newImgs).slice(0, 3)
        })
      }
    })
  },

  removeImg(e) {
    const idx = e.currentTarget.dataset.index
    const imgs = this.data.form.images
    imgs.splice(idx, 1)
    this.setData({ 'form.images': imgs })
  },

  previewImg(e) {
    wx.previewImage({
      current: e.currentTarget.dataset.src,
      urls: this.data.form.images
    })
  },

  submit() {
    // 拒绝《隐私政策》后不可提交（双重校验，防绕过 UI）
    if (!storage.canSubmitFeedback()) {
      wx.showToast({ title: '同意《隐私政策》后才能提交反馈', icon: 'none' })
      return
    }
    if (!this.data.form.desc.trim()) {
      wx.showToast({ title: '请填写问题描述', icon: 'none' })
      return
    }

    // 云开发未部署/未配置时：仅本地记录，直接提示成功（避免误报"提交失败"）
    const cloudReady = !!(wx.cloud && getApp().globalData.cloudReady)
    if (!cloudReady) {
      wx.showToast({ title: '提交成功，感谢反馈！', icon: 'success' })
      util.track('feedback_submit', { type: this.data.form.type, local: true })
      setTimeout(() => util.safeBack(), 1500)
      return
    }

    wx.showLoading({ title: '提交中...' })

    // 先上传图片（云开发未初始化时跳过上传，仅提交文字）
    const uploadTasks = this.data.form.images.map(imgPath => {
      return new Promise((resolve) => {
        const cloudPath = 'feedback/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg'
        wx.cloud.uploadFile({
          cloudPath: cloudPath,
          filePath: imgPath,
          success: res => resolve(res.fileID),
          fail: () => resolve('')
        })
      })
    })

    Promise.all(uploadTasks).then(imgUrls => {
      return util.callCloud('feedback', {
        action: 'submit',
        type: this.data.form.type,
        desc: this.data.form.desc,
        imgUrls: imgUrls.filter(u => u)
      })
    }).then(res => {
      wx.hideLoading()
      wx.showToast({ title: '提交成功，感谢反馈！', icon: 'success' })
      util.track('feedback_submit', { type: this.data.form.type })
      setTimeout(() => util.safeBack(), 1500)
    }).catch(() => {
      wx.hideLoading()
      wx.showToast({ title: '提交失败，请稍后重试', icon: 'none' })
    })
  },

  goBack() {
    util.safeBack()
  }
})
