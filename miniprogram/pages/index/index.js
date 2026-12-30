const app = getApp();

function parseJson(s) {
  try {
    return JSON.parse(s);
  } catch (e) {
    return null;
  }
}

Page({
  data: {
    src: "",
    analysis: null,
    result: null,
    busy: false,
    split: 50,
    fullW: 0,
    error: "",
  },

  chooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      sizeType: ["original"],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        this.setData({
          src: file.tempFilePath,
          result: null,
          analysis: null,
          error: "",
          split: 50,
          fullW: 0,
        });
        this.analyze(file.tempFilePath);
      },
      fail: (err) => {
        if (err && err.errMsg && err.errMsg.indexOf("cancel") >= 0) return;
        this.setData({ error: "选择图片失败：" + (err.errMsg || "未知错误") });
      },
    });
  },

  // 上传到 /api/analyze 做诊断（清晰度/噪声）
  analyze(filePath) {
    wx.uploadFile({
      url: app.globalData.baseUrl + "/api/analyze",
      filePath,
      name: "file",
      success: (res) => {
        const data = parseJson(res.data);
        if (!data || data.error) {
          this.setData({ error: (data && data.error) || "诊断失败" });
          return;
        }
        this.setData({ analysis: data });
      },
      fail: () => {
        // 分析失败不阻塞主流程
      },
    });
  },

  // 一键增强
  enhance() {
    if (this.data.busy || !this.data.src) return;
    this.setData({ busy: true, error: "" });
    wx.uploadFile({
      url: app.globalData.baseUrl + "/api/enhance",
      filePath: this.data.src,
      name: "file",
      success: (res) => {
        const data = parseJson(res.data);
        if (!data || data.error || !data.outputUrl) {
          this.setData({ busy: false, error: (data && data.error) || "增强失败" });
          return;
        }
        data.outputUrl = app.globalData.baseUrl + data.outputUrl;
        this.setData({ busy: false, result: data });
        this.measureCompare();
      },
      fail: (err) => {
        this.setData({
          busy: false,
          error: "上传失败：请确认本地服务已启动（" + app.globalData.baseUrl + "）。" + (err.errMsg || ""),
        });
      },
    });
  },

  // 量一下对比容器宽度，用于叠加层对齐
  measureCompare() {
    wx.nextTick(() => {
      const q = wx.createSelectorQuery();
      q.select("#compare").boundingClientRect((rect) => {
        if (rect && rect.width) this.setData({ fullW: rect.width });
      }).exec();
    });
  },

  // 拖动对比滑块
  onTouch(e) {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    if (!t) return;
    const q = wx.createSelectorQuery();
    q.select("#compare").boundingClientRect((rect) => {
      if (!rect || !rect.width) return;
      let pct = ((t.clientX - rect.left) / rect.width) * 100;
      pct = Math.max(0, Math.min(100, pct));
      this.setData({ split: Math.round(pct) });
    }).exec();
  },

  // 保存增强结果到相册
  saveResult() {
    if (!this.data.result) return;
    wx.downloadFile({
      url: this.data.result.outputUrl,
      success: (res) => {
        if (res.statusCode !== 200) {
          this.setData({ error: "下载结果失败（HTTP " + res.statusCode + "）" });
          return;
        }
        wx.saveImageToPhotosAlbum({
          filePath: res.tempFilePath,
          success: () => {
            wx.showToast({ title: "已保存到相册", icon: "success" });
          },
          fail: (err) => {
            if (err && err.errMsg && err.errMsg.indexOf("auth") >= 0) {
              this.setData({ error: "需要相册权限：请在设置中允许保存图片" });
            } else {
              this.setData({ error: "保存失败：" + ((err && err.errMsg) || "未知错误") });
            }
          },
        });
      },
      fail: (err) => {
        this.setData({ error: "下载失败：" + ((err && err.errMsg) || "未知错误") });
      },
    });
  },
});
