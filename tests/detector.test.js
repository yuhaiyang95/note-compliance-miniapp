const assert = require('assert');
const { detectCompliance, applyRemotePatches } = require('../utils/detector');

console.log('开始执行【精准命中 + 防日常误杀】双轨单元测试...');

// ==================== 一、防误杀基准测试集（日常真实笔记必须 0 误报） ====================
const normalNotes = [
  {
    scene: '旅行日记',
    text: '在云南大理旅行的最后一天，去洱海边吹了风，这是我今年最舒服、最放松的一次假期！'
  },
  {
    scene: '职场复盘',
    text: '今天终于顺利完成了公司级项目汇报，退回原单重新核对了物流单号 2026138123456789901，大家年底多多买点好吃的犒劳自己。'
  },
  {
    scene: '家居母婴日常',
    text: '换季收纳做完了，顺手用酒精棉片给手机和桌面消毒，指尖划破了一点贴上创可贴止血。'
  },
  {
    scene: '真伪避坑与穿搭分享',
    text: '这件基础款白T真是衣柜里最百搭、最耐看的一件！顺便教大家看洗标辨别真伪，千万别买到劣质假货踩雷啦～'
  },
  {
    scene: '护肤成分正常讨论',
    text: '干敏皮秋冬早C晚A建立耐受心得，刷酸后注意温和保湿舒缓泛红，不要贪多。'
  }
];

for (const item of normalNotes) {
  const res = detectCompliance(item.text);
  assert.strictEqual(
    res.counts.total,
    0,
    `【防误杀失败 - ${item.scene}】正常笔记被误报了敏感词：${res.uniqueHits.map((h) => h.word).join(', ')}`
  );
}
console.log(`✅ 5 大日常高频场景（旅行/职场/家居消毒/真伪测评/穿搭主观口语）全部 0 误杀通过！`);

// ==================== 二、明确违规与黑话精准捕获测试 ====================
// 1. 平台代称与导流黑话释义验证
const slangRes = detectCompliance('想拼单的去橙色软件或海鲜市场搜同款，也可以绿泡泡：abc_123 拉你进👗');
const slangWords = slangRes.uniqueHits.map((h) => h.word);
assert.ok(slangWords.includes('橙色软件'), '应检出橙色软件');
assert.ok(slangWords.includes('海鲜市场搜'), '应检出海鲜市场搜');
assert.ok(slangWords.includes('绿泡泡：abc_123'), '应整串检出绿泡泡及账号');
assert.ok(slangWords.includes('拉你进👗'), '应检出Emoji暗语拉你进👗');

// 2. 药监局/广告法明确红线词与一键替换
const lawRes = detectCompliance('这款药妆是全网第一销量冠军，食品级护肤100%有效，莆田公司级纯原版本');
const lawWords = lawRes.uniqueHits.map((h) => h.word);
assert.ok(lawWords.includes('药妆'), '应检出药监局禁用词“药妆”');
assert.ok(lawWords.includes('全网第一'), '应检出排他性绝对化用语“全网第一”');
assert.ok(lawWords.includes('食品级护肤'), '应检出药监局禁用词“食品级护肤”');
assert.ok(lawWords.includes('莆田公司级'), '组合词“莆田公司级”应精准捕获而单写“公司级”不误杀');

// 3. 动态数字夸大模板测试
const dynamicRes = detectCompliance('亲测半个月掉秤12斤，5天淡斑，宝妈副业日入500+，加我v信1281419236');
const dynamicWords = dynamicRes.uniqueHits.map((h) => h.word);
assert.ok(dynamicWords.includes('半个月掉秤12斤'));
assert.ok(dynamicWords.includes('5天淡斑'));
assert.ok(dynamicWords.includes('日入500+'));
assert.ok(dynamicWords.includes('加我v信1281419236'));

console.log('✅ 明确法规红线、专属引流黑话及动态数字模板全部精准捕获！');

// ==================== 三、云端热补丁（新增词 + 紧急屏蔽误杀词）测试 ====================
applyRemotePatches([
  {
    word: '小绿书搜',
    action: 'add',
    categoryKey: 'traffic_slang',
    level: 'high',
    reason: '云端热更新导流词'
  },
  {
    word: '求点赞',
    action: 'remove' // 模拟线上紧急屏蔽某个词不再报警
  }
]);

const patchedRes = detectCompliance('去小绿书搜同款，求点赞～');
const patchedWords = patchedRes.uniqueHits.map((h) => h.word);
assert.ok(patchedWords.includes('小绿书搜'), '云端热更新 add 词条应立即生效');
assert.ok(!patchedWords.includes('求点赞'), '云端热更新 remove 屏蔽词条应立即不再报错');

// 恢复空补丁清理测试状态
applyRemotePatches([]);
console.log('✅ 云端增量热更新（动态加词 + 紧急屏蔽误杀词）测试通过！');
