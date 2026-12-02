/**
 * 远程增量词库拉取与本地 Storage 缓存管理（免 SDK 纯原生 wx.request，0 包体积负担）
 * 支持两种云端实时操作（无需重发小程序版本）：
 * 1. action = "add"    -> 动态新增违禁词、黑话释义与一键替换词
 * 2. action = "remove" -> 动态屏蔽内置词库中的某个误杀词
 */

const remoteConfig = require('../config/remote');
const { applyRemotePatches } = require('./detector');

/**
 * 启动时优先同步加载本地已缓存的云端补丁（0 延迟生效）
 */
function loadCachedPatchesOnBoot() {
  if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') {
    return;
  }
  try {
    const cached = wx.getStorageSync(remoteConfig.STORAGE_CACHE_KEY);
    if (cached && Array.isArray(cached.items)) {
      applyRemotePatches(cached.items);
    }
  } catch (e) {
    // ignore storage read error
  }
}

/**
 * 后台静默拉取知晓云公开只读词库补丁表
 * @param {boolean} force 是否忽略冷却间隔强制刷新
 */
function syncRemoteLexiconSilently(force) {
  const clientId = (remoteConfig.MINAPP_CLIENT_ID || '').trim();
  if (!clientId || typeof wx === 'undefined' || typeof wx.request !== 'function') {
    return Promise.resolve({ synced: false, reason: 'unconfigured' });
  }

  try {
    if (!force && typeof wx.getStorageSync === 'function') {
      const cached = wx.getStorageSync(remoteConfig.STORAGE_CACHE_KEY);
      if (
        cached &&
        cached.updatedAt &&
        Date.now() - cached.updatedAt < remoteConfig.REFRESH_INTERVAL_MS
      ) {
        return Promise.resolve({ synced: false, reason: 'throttled', count: (cached.items || []).length });
      }
    }
  } catch (e) {
    // ignore
  }

  const endpoint = `https://${clientId}.myminapp.com/hserve/v2.2/table/${remoteConfig.PATCH_TABLE_NAME}/record/?limit=500&offset=0`;

  return new Promise((resolve) => {
    wx.request({
      url: endpoint,
      method: 'GET',
      timeout: 6000,
      header: {
        'X-Hydrogen-Client-ID': clientId,
        'Content-Type': 'application/json'
      },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data && Array.isArray(res.data.objects)) {
          const items = res.data.objects
            .filter((row) => row && row.word && row.enabled !== false)
            .map((row) => ({
              word: String(row.word).trim(),
              action: row.action === 'remove' ? 'remove' : 'add',
              categoryKey: row.category_key || 'traffic_slang',
              categoryName: row.category_name || '',
              level: ['high', 'medium', 'low'].includes(row.level) ? row.level : 'high',
              reason: row.reason || '',
              suggest: row.suggest || ''
            }));

          applyRemotePatches(items);

          try {
            wx.setStorageSync(remoteConfig.STORAGE_CACHE_KEY, {
              updatedAt: Date.now(),
              items
            });
          } catch (e) {
            // ignore storage write error
          }

          resolve({ synced: true, count: items.length });
        } else {
          resolve({ synced: false, reason: 'bad_status_' + res.statusCode });
        }
      },
      fail() {
        // 网络异常时静默降级使用内置保底词库，绝不影响用户正常查词
        resolve({ synced: false, reason: 'network_error' });
      }
    });
  });
}

module.exports = {
  loadCachedPatchesOnBoot,
  syncRemoteLexiconSilently
};
