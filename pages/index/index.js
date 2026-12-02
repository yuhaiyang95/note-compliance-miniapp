const { detectCompliance } = require('../../utils/detector');
const { checkOCRSupport, recognizeImagesSequentially } = require('../../utils/ocr');

const DEMO_NOTE_TEXT = `姐妹们必看神贴！这款熬夜修护面霜真的是全网第一好用，绝对是敏肌天花板级救星！
我之前换季泛红长痘，用它三天就彻底消炎杀菌、根治了反复烂脸，瞬间美白提亮，100%有效而且零副作用！
现在品牌方骨折价清仓，无效退款！想拿内部渠道优惠的姐妹赶紧加V：abc_88888 或者打 13812345678 找我领福利，觉得有用记得一键三连求点赞求收藏哦～`;

Page({
  data: {
    activeTab: 'text', // 'text' | 'image'
    inputText: '',
    textReport: null,

    ocrEnv: {
      supported: true,
      isDevtools: false,
      message: ''
    },
    selectedImages: [],
    ocrRunning: false,
    ocrProgressText: '',
    imageReports: [],
    riskyImageCount: 0
  },

  onLoad() {
    const ocrEnv = checkOCRSupport();
    this.setData({ ocrEnv });
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
  },

  // ==================== 文本合规检测交互 ====================
  onTextInput(e) {
    this.setData({
      inputText: e.detail.value || ''
    });
  },

  fillDemoText() {
    const report = detectCompliance(DEMO_NOTE_TEXT);
    this.setData({
      inputText: DEMO_NOTE_TEXT,
      textReport: report
    });
  },

  pasteFromClipboard() {
    wx.getClipboardData({
      success: (res) => {
        const clip = (res.data || '').trim();
        if (!clip) {
          wx.showToast({ title: '剪贴板为空', icon: 'none' });
          return;
        }
        const clippedText = clip.slice(0, 5000);
        const report = detectCompliance(clippedText);
        this.setData({
          inputText: clippedText,
          textReport: report
        });
      }
    });
  },

  clearText() {
    this.setData({
      inputText: '',
      textReport: null
    });
  },

  copyCurrentText() {
    if (!this.data.inputText) return;
    wx.setClipboardData({
      data: this.data.inputText,
      success: () => {
        wx.showToast({ title: '已复制到剪贴板', icon: 'success' });
      }
    });
  },

  runTextCheck() {
    const content = (this.data.inputText || '').trim();
    if (!content) {
      wx.showToast({ title: '请先输入或粘贴笔记文案', icon: 'none' });
      return;
    }
    const report = detectCompliance(this.data.inputText);
    this.setData({ textReport: report });
  },

  onTapHighlightWord(e) {
    const { word, category, level, reason, suggest } = e.currentTarget.dataset;
    wx.showModal({
      title: `${level}：「${word}」`,
      content: `分类：${category}\n\n风险原因：${reason}\n\n修改建议：${suggest}`,
      showCancel: false,
      confirmText: '知道了'
    });
  },

  // ==================== 配图端侧 VisionKit OCR 检测 ====================
  chooseNoteImages() {
    const remain = 9 - this.data.selectedImages.length;
    if (remain <= 0) return;

    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: (res) => {
        const newPaths = (res.tempFiles || []).map((f) => f.tempFilePath).filter(Boolean);
        if (!newPaths.length) return;
        this.setData({
          selectedImages: this.data.selectedImages.concat(newPaths),
          imageReports: [],
          riskyImageCount: 0
        });
      }
    });
  },

  removeImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const next = this.data.selectedImages.slice();
    next.splice(idx, 1);
    this.setData({
      selectedImages: next,
      imageReports: [],
      riskyImageCount: 0
    });
  },

  clearImages() {
    this.setData({
      selectedImages: [],
      imageReports: [],
      riskyImageCount: 0
    });
  },

  previewSelectedImage(e) {
    const src = e.currentTarget.dataset.src;
    if (!src) return;
    wx.previewImage({
      current: src,
      urls: this.data.selectedImages.length ? this.data.selectedImages : [src]
    });
  },

  async runImageOCRCheck() {
    if (this.data.ocrRunning || !this.data.selectedImages.length) return;

    const envCheck = checkOCRSupport();
    this.setData({ ocrEnv: envCheck });
    if (!envCheck.supported) {
      wx.showModal({
        title: '需在手机真机运行',
        content: envCheck.message,
        showCancel: false,
        confirmText: '明白'
      });
      return;
    }

    this.setData({
      ocrRunning: true,
      ocrProgressText: `正在识别 (1/${this.data.selectedImages.length})...`,
      imageReports: [],
      riskyImageCount: 0
    });

    try {
      const rawResults = await recognizeImagesSequentially(
        this.data.selectedImages,
        (current, total) => {
          this.setData({
            ocrProgressText: `正在识别 (${current}/${total})...`
          });
        }
      );

      let riskyCount = 0;
      const reports = rawResults.map((item) => {
        const hasText = Boolean(item.text && item.text.trim());
        const report = hasText ? detectCompliance(item.text) : null;
        if (report && report.counts.total > 0) {
          riskyCount += 1;
        }
        return {
          index: item.index,
          imagePath: item.imagePath,
          hasText,
          text: item.text,
          report
        };
      });

      this.setData({
        ocrRunning: false,
        ocrProgressText: '',
        imageReports: reports,
        riskyImageCount: riskyCount
      });
    } catch (err) {
      this.setData({
        ocrRunning: false,
        ocrProgressText: ''
      });
      wx.showModal({
        title: '配图识别提示',
        content: (err && err.message) || '端侧 OCR 识别未能完成，请在手机微信真机环境下重试',
        showCancel: false
      });
    }
  },

  sendOCRTextToEditor(e) {
    const text = e.currentTarget.dataset.text || '';
    if (!text) return;
    const report = detectCompliance(text);
    this.setData({
      activeTab: 'text',
      inputText: text,
      textReport: report
    });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
  }
});
