const assert = require('assert');
const { detectCompliance } = require('../utils/detector');

console.log('开始执行合规检测引擎单元测试...');

// 1. 纯净正常种草文案
const cleanRes = detectCompliance('今天给大家分享一款我秋冬很爱用的保湿面霜，质地润而不油，干皮日常维稳很舒服～');
assert.strictEqual(cleanRes.score, 100, '纯净文案应得 100 分');
assert.strictEqual(cleanRes.counts.total, 0, '纯净文案不应误报违禁词');

// 2. 广告法极限词 + 医疗词 + 谐音导流 + 手机号 + 诱导互动
const riskyText = '全网第一好用的神仙水！三天根治痘印消炎杀菌，100%有效！想买的私我v：shop_998 或电联 13987654321，必看神贴求点赞！';
const riskyRes = detectCompliance(riskyText);
assert.ok(riskyRes.counts.high >= 5, '应检出多处高危违禁词与导流信息');
assert.ok(riskyRes.counts.low >= 1, '应检出诱导互动敏感词');
assert.strictEqual(riskyRes.statusLevel, 'danger', '包含高危词时状态应为 danger');

// 验证切分后拼接与原文一字不差
const reconstructed = riskyRes.segments.map((s) => s.text).join('');
assert.strictEqual(reconstructed, riskyText, '分片高亮拼接后必须与原文完全一致');

// 3. 验证长串普通单号数字不被误判为 11 位手机号
const orderRes = detectCompliance('本次物流订单编号为 2026138123456789901，请查收');
assert.strictEqual(orderRes.counts.total, 0, '超长订单编号不应误报为手机号');

// 4. 验证夹空格绕过检测（如“全 网 第 一”）
const spacedRes = detectCompliance('这款真的是全 网 第 一划算');
assert.strictEqual(spacedRes.counts.high, 1, '词中间夹空格也应被 DFA 引擎识别');
assert.strictEqual(spacedRes.uniqueHits[0].word, '全 网 第 一');

console.log('✅ 全部测试用例通过！引擎输出示例：', {
  score: riskyRes.score,
  counts: riskyRes.counts,
  hitWords: riskyRes.uniqueHits.map((h) => h.word)
});
