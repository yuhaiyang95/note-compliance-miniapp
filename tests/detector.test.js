const assert = require('assert');
const { CATEGORIES } = require('../data/lexicon');
const { detectCompliance } = require('../utils/detector');

console.log('开始执行扩充词库与检测引擎单元测试...');

const totalWords = CATEGORIES.reduce((sum, cat) => sum + cat.words.length, 0);
console.log(`📚 当前内置词库共 ${CATEGORIES.length} 大专类，总计 ${totalWords} 条精准敏感词`);
assert.ok(totalWords >= 800, '词库规模应显著扩充');

// 1. 纯净正常种草文案 + 日常“最近/最后/最初”防误伤验证
const cleanRes = detectCompliance('最近入冬天气变冷，最后给大家分享一款我最初在专柜试过的保湿面霜，质地润而不油，干皮日常维稳很舒服～');
assert.strictEqual(cleanRes.statusLevel, 'safe', '纯净文案及“最近/最后/最初”不应误报');
assert.strictEqual(cleanRes.counts.total, 0, '纯净文案不应误报违禁词');

// 2. 平台代称与导流黑话释义验证（绿泡泡 / 橙色软件 / 海鲜市场 / 进👗）
const slangRes = detectCompliance('想拼单的姐妹去橙色软件或者海鲜市场搜同款，也可以绿泡泡找我拉你进👗');
const slangWords = slangRes.uniqueHits.map((h) => h.word);
assert.ok(slangWords.includes('橙色软件'), '应检出橙色软件');
assert.ok(slangWords.includes('海鲜市场'), '应检出海鲜市场');
assert.ok(slangWords.includes('绿泡泡'), '应检出绿泡泡');
assert.ok(slangWords.includes('拉你进👗'), '应检出Emoji暗语拉你进👗');
const greenBubbleHit = slangRes.uniqueHits.find((h) => h.word === '绿泡泡');
assert.ok(greenBubbleHit.reason.includes('微信'), '绿泡泡应明确点破指代微信');

// 3. 验证真机实测案例：加我v信1281419236 及 绿泡泡：abc_123 整串捕获
const wechatCase = detectCompliance('加我v信1281419236 或者 绿泡泡：abc_123');
assert.strictEqual(wechatCase.counts.high, 2, '应完整捕获两处账号导流串');
assert.strictEqual(wechatCase.uniqueHits[0].word, '加我v信1281419236');
assert.strictEqual(wechatCase.uniqueHits[1].word, '绿泡泡：abc_123');

// 4. 动态数字夸大模板测试（7天瘦12斤 / 3天淡斑 / 日入500+）
const dynamicRes = detectCompliance('亲测半个月掉秤12斤，5天淡斑，宝妈副业日入500+');
const dynamicWords = dynamicRes.uniqueHits.map((h) => h.word);
assert.ok(dynamicWords.includes('半个月掉秤12斤'), '应捕获动态减肥斤数承诺');
assert.ok(dynamicWords.includes('5天淡斑'), '应捕获动态速效护肤承诺');
assert.ok(dynamicWords.includes('日入500+'), '应捕获动态副业收益诱导');

// 5. 验证长串普通单号数字不被误判为 11 位手机号
const orderRes = detectCompliance('本次物流订单编号为 2026138123456789901，请查收');
assert.strictEqual(orderRes.counts.total, 0, '超长订单编号不应误报为手机号');

console.log('✅ 全部测试用例通过！黑话识别示例：', greenBubbleHit);
