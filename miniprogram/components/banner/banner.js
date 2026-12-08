// components/banner/banner.js - 全屏Banner轮播
Component({
  properties: {
    banners: {
      type: Array,
      value: []
    }
  },
  data: {
    failedList: []
  },
  methods: {
    onSwiperChange(e) {
      this.triggerEvent('change', { current: e.detail.current })
    },
    onTap(e) {
      this.triggerEvent('tap', e.currentTarget.dataset.item)
    },
    onImgError(e) {
      const idx = e.currentTarget.dataset.index
      if (this.data.failedList.indexOf(idx) < 0) {
        this.setData({ failedList: this.data.failedList.concat(idx) })
      }
    }
  }
})
