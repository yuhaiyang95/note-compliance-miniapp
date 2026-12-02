const { detectCompliance } = require('../../utils/detector');
const { checkOCRSupport, recognizeImagesSequentially } = require('../../utils/ocr');

const DEMO_NOTE_TEXT = `姐妹们必看神贴！这款熬夜面霜真的是全网第一好用，3天美白淡斑、消炎杀菌！
同款在橙色软件都断货了，想拼单的绿泡泡：abc_888 拉你进👗，亲测半个月掉秤10斤，求点赞求收藏～`;

Page({
  data: {
    activeTab: 'text',
    inputText: '',
    isReviewMode: false,
    textReport: null,
    activeWord: '',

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
    this.setData({ ocrEnv: checkOCRSupport() });
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
  },

  // ==================== 文案检测与一键改词 ====================
  onTextInput(e) {
    this.setData({ inputText: e.detail.value || '' });
  },

  enterEditMode() {
    this.setData({
      isReviewMode: false,
      activeWord: ''
    });
  },

  fillDemoText() {
    const report = detectCompliance(DEMO_NOTE_TEXT);
    this.setData({
      inputText: DEMO_NOTE_TEXT,
      textReport: report,
      isReviewMode: true,
      activeWord: report.uniqueHits.length ? report.uniqueHits[0].word : ''
    });
  },

  pasteAndCheck() {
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
          textReport: report,
          isReviewMode: true,
          activeWord: report.uniqueHits.length ? report.uniqueHits[0].word : ''
        });
      }
    });
  },

  clearText() {
    this.setData({
      inputText: '',
      textReport: null,
      isReviewMode: false,
      activeWord: ''
    });
  },

  copyCurrentText() {
    if (!this.data.inputText) return;
    wx.setClipboardData({
      data: this.data.inputText,
      success: () => {
        wx.showToast({ title: '已复制文案', icon: 'success' });
      }
    });
  },

  runTextCheck() {
    const content = (this.data.inputText || '').trim();
    if (!content) {
      wx.showToast({ title: '请先输入或粘贴文案', icon: 'none' });
      return;
    }
    const report = detectCompliance(this.data.inputText);
    this.setData({
      textReport: report,
      isReviewMode: true,
      activeWord: report.uniqueHits.length ? report.uniqueHits[0].word : ''
    });
  },

  focusHitWord(e) {
    const word = e.currentTarget.dataset.word || '';
    this.setData({ activeWord: word });
  },

  applyQuickReplace(e) {
    const { target, replacement } = e.currentTarget.dataset;
    if (!target) return;
    const nextText = (this.data.inputText || '').split(target).join(replacement || '');
    const report = detectCompliance(nextText);
    this.setData({
      inputText: nextText,
      textReport: report,
      activeWord: report.uniqueHits.length ? report.uniqueHits[0].word : ''
    });
    wx.showToast({
      title: replacement ? `已替为「${replacement}」` : '已移除该词',
      icon: 'none'
    });
  },

  // ==================== 配图检测（异常优先排序，首屏直见风险） ====================
  chooseNoteImages() {
    const currentList = this.data.imageReports.length > 0 ? [] : this.data.selectedImages;
    const remain = 9 - currentList.length;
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
          selectedImages: currentList.concat(newPaths),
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
      ocrProgressText: `识别中 (${1}/${this.data.selectedImages.length})...`
    });

    try {
      const rawResults = await recognizeImagesSequentially(
        this.data.selectedImages,
        (current, total) => {
          this.setData({
            ocrProgressText: `识别中 (${current}/${total})...`
          });
        }
      );

      let riskyCount = 0;
      const reports = rawResults.map((item) => {
        const hasText = Boolean(item.text && item.text.trim());
        const report = hasText ? detectCompliance(item.text) : null;
        const hitWords = report ? report.uniqueHits.map((h) => h.word) : [];
        if (hitWords.length > 0) {
          riskyCount += 1;
        }
        return {
          index: item.index,
          imagePath: item.imagePath,
          hasText,
          text: item.text,
          report,
          hitSummary: hitWords.join('、'),
          sortScore: report ? report.counts.high * 100 + report.counts.total : -1
        };
      });

      // 有风险的图片优先排在首屏顶部
      reports.sort((a, b) => b.sortScore - a.sortScore || a.index - b.index);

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
        title: '识别提示',
        content: (err && err.message) || '端侧识别未完成，请在真机重试',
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
      textReport: report,
      isReviewMode: true,
      activeWord: report.uniqueHits.length ? report.uniqueHits[0].word : ''
    });
    wx.pageScrollTo({ scrollTop: 0, duration: 150 });
  }
});
