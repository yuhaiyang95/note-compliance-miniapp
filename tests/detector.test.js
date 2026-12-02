const assert = require('assert');
const { detectCompliance } = require('../utils/detector');

console.log('开始执行合规检测引擎单元测试...');

// 1. 纯净正常种草文案
const cleanRes = detectCompliance('今天给大家分享一款我秋冬很爱用的保湿面霜，质地润而不油，干皮日常维稳很舒服～');
assert.strictEqual(cleanRes.statusLevel, 'safe', '纯净文案应判定为 safe');
assert.strictEqual(cleanRes.counts.total, 0, '纯净文案不应误报违禁词');

// 2. 验证真机实测案例：加我v信1281419236 应整串完整命中，不截断
const wechatCase = detectCompliance('加我v信1281419236');
assert.strictEqual(wechatCase.counts.high, 1, '应作为 1 处完整高危导流项检出');
assert.strictEqual(wechatCase.uniqueHits[0].word, '加我v信1281419236', '应整串命中微信号导流，不截断后半段');
assert.strictEqual(wechatCase.uniqueHits[0].allowRemove, true, '导流项应支持一键移除');

// 3. 混合风险词与一键替换候选验证
const riskyText = '全网第一好用的神仙水！三天根治痘印消炎杀菌，100%有效！想买的私我v：shop_998 或电联 13987654321，必看神贴求点赞！';
const riskyRes = detectCompliance(riskyText);
assert.ok(riskyRes.counts.high >= 5, '应检出多处高危违禁词与导流信息');
assert.ok(riskyRes.counts.low >= 1, '应检出诱导互动敏感词');
assert.ok(riskyRes.uniqueHits[0].replaceOptions.length > 0, '高频违禁词应生成可点击的一键替换候选词');

const reconstructed = riskyRes.segments.map((s) => s.text).join('');
assert.strictEqual(reconstructed, riskyText, '分片高亮拼接后必须与原文完全一致');

// 4. 验证长串普通单号数字不被误判为 11 位手机号
const orderRes = detectCompliance('本次物流订单编号为 2026138123456789901，请查收');
assert.strictEqual(orderRes.counts.total, 0, '超长订单编号不应误报为手机号');

// 5. 验证夹空格绕过检测
const spacedRes = detectCompliance('这款真的是全 网 第 一划算');
assert.strictEqual(spacedRes.counts.high, 1, '词中间夹空格也应被 DFA 引擎识别');
assert.strictEqual(spacedRes.uniqueHits[0].word, '全 网 第 一');

console.log('✅ 全部测试用例通过！真机案例输出：', wechatCase.uniqueHits[0]);
