// components/status-view/status-view.js - 全局状态组件（任务28）
// 三种状态：loading（加载动画）/ empty（空状态+引导文案）/ error（网络异常+重试按钮）
// 用法：<status-view status="{{pageStatus}}" text="..." subText="..." bind:retry="onRetry" />
Component({
  options: {
    // 允许页面 wxss 直接微调组件内部样式（如 margin）
    addGlobalClass: true
  },

  properties: {
    // 'loading' | 'empty' | 'error'，空字符串/其他值时不渲染
    status: {
      type: String,
      value: ''
    },
    // 空状态主文案
    text: {
      type: String,
      value: '暂无内容'
    },
    // 空状态引导文案
    subText: {
      type: String,
      value: '内容持续更新中，敬请期待'
    },
    // 空状态引导按钮文案（为空则不显示按钮，点击触发 action 事件）
    actionText: {
      type: String,
      value: ''
    },
    // 加载中文案
    loadingText: {
      type: String,
      value: '正在加载…'
    },
    // 网络异常文案
    errorText: {
      type: String,
      value: '网络似乎开小差了'
    },
    // 重试按钮文案
    retryText: {
      type: String,
      value: '重新加载'
    }
  },

  methods: {
    // 网络异常 → 点击重试，页面监听 retry 事件重新发起请求
    onRetry() {
      this.triggerEvent('retry')
    },
    // 空状态引导按钮 → 页面监听 action 事件（如"去角色图鉴看看"）
    onAction() {
      this.triggerEvent('action')
    }
  }
})
