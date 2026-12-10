// components/privacy-popup/index.js - 首次打开隐私弹窗
// 规则：
//   1. 首次打开（本地未选择过）弹出，展示《用户服务协议》与《隐私政策》入口
//   2. 不默认勾选/代替用户同意：弹出后"同意并继续"即可直接点击
//   3. 用户可点"不同意并继续浏览"拒绝——拒绝后仍可使用全部攻略功能，
//      仅"意见反馈"提交功能置灰不可用（见 feedback 页 canSubmitFeedback 校验）
//   4. 同意或拒绝均写入本地缓存，之后不再重复弹出；拒绝后可在《隐私政策》页补点同意
//   5. 小程序无登录功能；弹窗如实提示「订阅提醒会保存用于推送的 OpenID 标识」
//   6. 协议重大变更时，storage.js 会升级 PRIVACY_KEY 版本号，老用户重新弹出本弹窗
var storage = require('../../utils/storage.js')

Component({
  data: {
    visible: false
  },

  attached() {
    this.checkStatus()
  },

  // 页面从后台切回等场景重新挂载时再校验一次
  pageLifetimes: {
    show() {
      this.checkStatus()
    }
  },

  methods: {
    // 已同意或已拒绝过（做过选择）则不再弹窗
    checkStatus() {
      if (storage.getPrivacyStatus() !== 'none') return
      this.setData({ visible: true })
    },

    // 同意并关闭：记录到本地，此后不再弹出
    onAgree() {
      storage.setPrivacyAgreed()
      this.setData({ visible: false })
      this.triggerEvent('agree')
    },

    // 拒绝并继续浏览：攻略功能全部可用，仅反馈提交置灰
    onReject() {
      storage.setPrivacyRejected()
      this.setData({ visible: false })
      wx.showToast({ title: '已拒绝，反馈功能将不可用', icon: 'none' })
      this.triggerEvent('reject')
    },

    // 查看《用户服务协议》
    goTerms() {
      wx.navigateTo({ url: '/pages/agreement/terms/index' })
    },

    // 查看《隐私政策》
    goPrivacy() {
      wx.navigateTo({ url: '/pages/agreement/privacy/index' })
    },

    // 阻止穿透滚动
    noop() {}
  }
})
