/**
 * 纯前端合规检测引擎：DFA (Trie) 最长匹配 + 导流变体正则引擎
 * 完全运行在小程序客户端本地，0 后端开销，毫秒级响应
 */

const { CATEGORIES, SUGGEST_MAP } = require('../data/lexicon');

const LEVEL_WEIGHT = {
  high: 3,
  medium: 2,
  low: 1
};

const LEVEL_META = {
  high: { label: '高危必改', badgeClass: 'badge-high', highlightClass: 'hl-high' },
  medium: { label: '限流预警', badgeClass: 'badge-medium', highlightClass: 'hl-medium' },
  low: { label: '谨慎使用', badgeClass: 'badge-low', highlightClass: 'hl-low' }
};

let cachedTrieRoot = null;

/**
 * 构建 DFA Trie 树（惰性初始化，全局仅构建一次）
 */
function getTrieRoot() {
  if (cachedTrieRoot) {
    return cachedTrieRoot;
  }
  const root = Object.create(null);

  for (let i = 0; i < CATEGORIES.length; i++) {
    const cat = CATEGORIES[i];
    const words = cat.words || [];
    for (let j = 0; j < words.length; j++) {
      const rawWord = words[j];
      if (!rawWord) continue;
      const normalized = rawWord.toLowerCase();
      let node = root;
      for (let k = 0; k < normalized.length; k++) {
        const ch = normalized[k];
        if (!node[ch]) {
          node[ch] = Object.create(null);
        }
        node = node[ch];
      }
      // 若同一个词出现在多个分类，保留风险更高的分类
      if (!node.$end || LEVEL_WEIGHT[cat.level] > LEVEL_WEIGHT[node.$end.level]) {
        node.$end = {
          word: rawWord,
          categoryKey: cat.key,
          categoryName: cat.name,
          level: cat.level,
          reason: cat.reason,
          suggest: SUGGEST_MAP[rawWord] || getDefaultSuggestion(cat.key)
        };
      }
    }
  }

  cachedTrieRoot = root;
  return root;
}

function getDefaultSuggestion(categoryKey) {
  switch (categoryKey) {
    case 'ad_extreme':
      return '建议替换为客观描述或个人真实感受（如“很喜欢”、“常用款”）';
    case 'medical_claim':
      return '建议改为日常护理感受（如“舒缓”、“保湿”、“改善状态”），避免医疗字眼';
    case 'traffic_diversion':
      return '请直接删除站外联系方式或导流话术，以免触发账号限流';
    case 'exaggerated_effect':
      return '建议弱化速效与承诺式表述，改为循序渐进的真实体验分享';
    case 'induce_interact':
      return '建议改为自然温和的交流语气（如“欢迎评论区聊聊你的看法～”）';
    default:
      return '建议调整为更自然平实的表述';
  }
}

/**
 * 扫描 DFA 词库命中项（最长匹配优先）
 */
function scanByDFA(text) {
  const root = getTrieRoot();
  const lower = text.toLowerCase();
  const len = lower.length;
  const matches = [];

  for (let i = 0; i < len; i++) {
    let node = root;
    let lastMatch = null;
    let lastEndIndex = -1;

    for (let j = i; j < len; j++) {
      const ch = lower[j];
      // 允许词中间夹杂单个空格或零宽字符防绕过（仅在已经匹配了首字符后允许跳过空白）
      if (j > i && (ch === ' ' || ch === '\u200b' || ch === '\u200c')) {
        continue;
      }
      if (!node[ch]) {
        break;
      }
      node = node[ch];
      if (node.$end) {
        lastMatch = node.$end;
        lastEndIndex = j + 1;
      }
    }

    if (lastMatch && lastEndIndex > i) {
      matches.push({
        start: i,
        end: lastEndIndex,
        matchedText: text.slice(i, lastEndIndex),
        standardWord: lastMatch.word,
        categoryKey: lastMatch.categoryKey,
        categoryName: lastMatch.categoryName,
        level: lastMatch.level,
        reason: lastMatch.reason,
        suggest: lastMatch.suggest
      });
      // 跳过已匹配的最长词主体，减少重复子串干扰
      i = lastEndIndex - 1;
    }
  }

  return matches;
}

/**
 * 导流谐音变体、手机号、微信号、外链正则规则引擎
 * 注：不使用正则后行断言 (?<!)，确保所有 iOS/Android 小程序环境 100% 兼容
 */
function scanByRegexRules(text) {
  const regexRules = [
    {
      // 谐音导流：加V / +薇 / 私我发v / 威信 / 薇❤️ / vx: xxx（连同后方跟随的账号串一并高亮）
      pattern: /(?:(?:[加➕＋私戳留滴]\s*(?:我|俺|个|下)?\s*[vV薇威微]|[vV薇威微]\s*[信xX号❤️💚💬])(?:\s*[:：]?\s*[a-zA-Z0-9_-]{4,20})?|(?:[vV][xX]|[wW][xX]|[wW]e[cC]hat)\s*[:：号]?\s*[a-zA-Z0-9_-]{4,20})/g,
      categoryKey: 'traffic_diversion',
      categoryName: '站外导流变体',
      level: 'high',
      reason: '检测到疑似微信号或谐音站外引流暗语，极易触发机器审核限流或禁言',
      suggest: '请删除谐音引流字眼及字母数字账号串'
    },
    {
      // 中国大陆 11 位手机号（兼容空格或短横线分隔，手动校验前后非数字边界）
      pattern: /(1[3-9]\d[\s-]{0,2}\d{4}[\s-]{0,2}\d{4})/g,
      boundaryDigitCheck: true,
      categoryKey: 'traffic_diversion',
      categoryName: '疑似手机号码',
      level: 'high',
      reason: '正文或配图出现连续手机号数字会被判定为站外导流营销',
      suggest: '请移除手机号码，避免暴露隐私及违规引流'
    },
    {
      // 外部网址链接
      pattern: /(?:https?:\/\/|www\.)[a-zA-Z0-9][-a-zA-Z0-9]{0,62}(?:\.[a-zA-Z0-9][-a-zA-Z0-9]{0,62})+(?:\/[^\s，。！？、）)]*)?/gi,
      categoryKey: 'traffic_diversion',
      categoryName: '站外网址链接',
      level: 'high',
      reason: '非报备笔记附带外部网页链接会被直接拦截或仅自己可见',
      suggest: '请删除外部链接网址'
    },
    {
      // 100% / 99.99% 绝对化数字承诺变体
      pattern: /100\s*%\s*(?:有效|纯天然|成功|正品|治愈|美白|瘦身|无添加)/g,
      categoryKey: 'ad_extreme',
      categoryName: '绝对化数据承诺',
      level: 'high',
      reason: '100% 搭配功效承诺属于典型广告法高危绝对化表述',
      suggest: '建议删除“100%”，改为真实的个人使用感受'
    }
  ];

  const matches = [];

  for (let r = 0; r < regexRules.length; r++) {
    const rule = regexRules[r];
    rule.pattern.lastIndex = 0;
    let m;
    while ((m = rule.pattern.exec(text)) !== null) {
      const matchedStr = m[0];
      const start = m.index;
      const end = start + matchedStr.length;

      if (rule.boundaryDigitCheck) {
        const prevChar = start > 0 ? text[start - 1] : '';
        const nextChar = end < text.length ? text[end] : '';
        if (/\d/.test(prevChar) || /\d/.test(nextChar)) {
          continue;
        }
      }

      matches.push({
        start,
        end,
        matchedText: matchedStr,
        standardWord: matchedStr,
        categoryKey: rule.categoryKey,
        categoryName: rule.categoryName,
        level: rule.level,
        reason: rule.reason,
        suggest: rule.suggest
      });
    }
  }

  return matches;
}

/**
 * 合并并消解重叠的命中区间（优先保留高风险等级、更长的匹配）
 */
function mergeMatches(rawMatches) {
  if (!rawMatches.length) return [];

  const sorted = rawMatches.slice().sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const weightDiff = LEVEL_WEIGHT[b.level] - LEVEL_WEIGHT[a.level];
    if (weightDiff !== 0) return weightDiff;
    return (b.end - b.start) - (a.end - a.start);
  });

  const resolved = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const prev = resolved[resolved.length - 1];

    // 无重叠直接推入
    if (curr.start >= prev.end) {
      resolved.push(curr);
      continue;
    }

    // 发生重叠时：如果当前项风险等级显著高于前一项，且覆盖核心区域，则替换前一项
    if (LEVEL_WEIGHT[curr.level] > LEVEL_WEIGHT[prev.level] && curr.end > prev.end) {
      resolved[resolved.length - 1] = curr;
    }
  }

  return resolved;
}

/**
 * 执行完整合规检测
 * @param {string} content 待检测笔记标题+正文或 OCR 提取文本
 */
function detectCompliance(content) {
  const startTime = Date.now();
  const text = typeof content === 'string' ? content : '';

  if (!text.trim()) {
    return {
      score: 100,
      statusText: '请输入待检测内容',
      statusLevel: 'safe',
      elapsedMs: 0,
      charCount: 0,
      counts: { total: 0, high: 0, medium: 0, low: 0 },
      segments: [],
      uniqueHits: []
    };
  }

  const dfaMatches = scanByDFA(text);
  const regexMatches = scanByRegexRules(text);
  const finalMatches = mergeMatches(dfaMatches.concat(regexMatches));

  // 构建用于前端富文本分片渲染的 segments
  const segments = [];
  let cursor = 0;
  const counts = { total: finalMatches.length, high: 0, medium: 0, low: 0 };
  const uniqueMap = Object.create(null);

  for (let i = 0; i < finalMatches.length; i++) {
    const hit = finalMatches[i];
    if (hit.start > cursor) {
      segments.push({
        id: 'seg_plain_' + i + '_' + cursor,
        text: text.slice(cursor, hit.start),
        isHit: false
      });
    }

    counts[hit.level] = (counts[hit.level] || 0) + 1;
    const meta = LEVEL_META[hit.level];

    segments.push({
      id: 'seg_hit_' + i + '_' + hit.start,
      text: hit.matchedText,
      isHit: true,
      level: hit.level,
      levelLabel: meta.label,
      highlightClass: meta.highlightClass,
      categoryName: hit.categoryName,
      reason: hit.reason,
      suggest: hit.suggest
    });

    const uniqueKey = hit.level + '::' + hit.matchedText.toLowerCase();
    if (!uniqueMap[uniqueKey]) {
      uniqueMap[uniqueKey] = {
        word: hit.matchedText,
        count: 1,
        level: hit.level,
        levelLabel: meta.label,
        badgeClass: meta.badgeClass,
        categoryName: hit.categoryName,
        reason: hit.reason,
        suggest: hit.suggest
      };
    } else {
      uniqueMap[uniqueKey].count += 1;
    }

    cursor = hit.end;
  }

  if (cursor < text.length) {
    segments.push({
      id: 'seg_tail_' + cursor,
      text: text.slice(cursor),
      isHit: false
    });
  }

  // 按风险等级（高 -> 中 -> 低）及出现频次排序汇总列表
  const uniqueHits = Object.keys(uniqueMap)
    .map((k) => uniqueMap[k])
    .sort((a, b) => {
      const diff = LEVEL_WEIGHT[b.level] - LEVEL_WEIGHT[a.level];
      return diff !== 0 ? diff : b.count - a.count;
    });

  // 计算直观的合规健康分（0 - 100）
  const deduction = counts.high * 22 + counts.medium * 10 + counts.low * 4;
  const score = Math.max(0, 100 - deduction);

  let statusLevel = 'safe';
  let statusText = '暂未发现明显违禁与导流风险词';
  if (counts.high > 0) {
    statusLevel = 'danger';
    statusText = `发现 ${counts.high} 处高危风险词，强烈建议修改后再发布`;
  } else if (counts.medium > 0) {
    statusLevel = 'warning';
    statusText = `发现 ${counts.medium} 处限流预警词，建议优化表述`;
  } else if (counts.low > 0) {
    statusLevel = 'notice';
    statusText = `仅发现 ${counts.low} 处营销/互动敏感词，整体风险较低`;
  }

  return {
    score,
    statusText,
    statusLevel,
    elapsedMs: Math.max(1, Date.now() - startTime),
    charCount: text.length,
    counts,
    segments,
    uniqueHits
  };
}

module.exports = {
  detectCompliance
};
