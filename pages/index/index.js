const { detectCompliance } = require('../../utils/detector');

const DEMO_NOTE_TEXT = `这款日本药妆面霜真的是全网第一好用，3天变白、消炎祛痘100%有效！
同款在橙色软件都断货了，想拼单的绿泡泡：abc_888 拉你进👗，亲测半个月掉秤10斤，求点赞～`;

Page({
  data: {
    inputText: '',
    isReviewMode: false,
    textReport: null,
    activeWord: ''
  },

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
  }
});
