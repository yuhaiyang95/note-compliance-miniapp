const { loadCachedPatchesOnBoot, syncRemoteLexiconSilently } = require('./utils/remoteLexicon');

App({
  globalData: {
    version: '1.1.0'
  },
  onLaunch() {
    // 1. 0延迟加载本地缓存的云端增量词库补丁
    loadCachedPatchesOnBoot();
    // 2. 后台静默同步知晓云最新增量词库（断网自动降级内置保底词库）
    syncRemoteLexiconSilently(false);
  }
});
