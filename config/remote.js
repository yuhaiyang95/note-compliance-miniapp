/**
 * 知晓云（0元免费版）远程词库热更新配置
 * 激活创建应用后自动填入 clientId，对应合法域名为 https://<clientId>.myminapp.com
 */
module.exports = {
  // 知晓云应用 Client ID（对应已备案合法域名 https://e37449a59f499844feb0.myminapp.com）
  MINAPP_CLIENT_ID: 'e37449a59f499844feb0',
  // 云端增量词库数据表名
  PATCH_TABLE_NAME: 'lexicon_patch',
  // 本地缓存键名与最小刷新间隔（毫秒，默认 10 分钟内重复打开直接走本地缓存，极省免费额度）
  STORAGE_CACHE_KEY: 'LEXICON_REMOTE_PATCH_CACHE_V1',
  REFRESH_INTERVAL_MS: 10 * 60 * 1000
};
