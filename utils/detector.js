/**
 * 纯前端合规检测引擎：DFA (Trie) 最长匹配 + 动态模板/导流黑话正则引擎 + 云端热补丁支持
 * 完全运行在小程序客户端本地，内置保底词库 + 远程静默增量更新
 */

const { CATEGORIES, SLANG_EXPLAIN_MAP, SUGGEST_MAP } = require('../data/lexicon');

const LEVEL_WEIGHT = {
  high: 3,
  medium: 2,
  low: 1
};

const LEVEL_META = {
  high: { label: '高危', badgeClass: 'badge-high', highlightClass: 'hl-high' },
  medium: { label: '预警', badgeClass: 'badge-medium', highlightClass: 'hl-medium' },
  low: { label: '谨慎', badgeClass: 'badge-low', highlightClass: 'hl-low' }
};

const CATEGORY_NAME_MAP = CATEGORIES.reduce((acc, item) => {
  acc[item.key] = { name: item.name, reason: item.reason, level: item.level };
  return acc;
}, Object.create(null));

const REMOVABLE_CATEGORIES = {
  traffic_slang: true,
  illegal_trade: true
};

let cachedTrieRoot = null;
let remoteAddedItems = [];
let remoteBlockedSet = Object.create(null);

function getDefaultSuggestion(categoryKey) {
  switch (categoryKey) {
    case 'traffic_slang':
      return '删除站外平台代称或私域引流话术';
    case 'illegal_trade':
      return '删除违规交易、仿品黑话或管控品描述';
    case 'ad_extreme':
      return '替换为客观描述或个人主观感受（如“很喜欢”、“常用款”）';
    case 'medical_claim':
      return '改为日常护理感受（如“舒缓”、“温和修护”），避免医疗与药妆词';
    case 'beauty_health_warn':
      return '带货推广建议弱化功效承诺；纯个人生活记录可忽略';
    case 'finance_superstition':
      return '弱化收益承诺或玄学断言，改为经验复盘或文化交流';
    case 'induce_clickbait':
      return '改为自然温和的交流语气，减少硬广促销感';
    default:
      return '调整为自然平实的个人分享表述';
  }
}

function parseReplaceOptions(suggestText, categoryKey) {
  const allowRemove = Boolean(REMOVABLE_CATEGORIES[categoryKey]);
  if (!suggestText) {
    return { options: [], allowRemove };
  }
  const trimmed = suggestText.trim();
  if (
    trimmed.startsWith('（') ||
    trimmed.startsWith('(') ||
    trimmed.startsWith('请') ||
    trimmed.startsWith('建议') ||
    trimmed.startsWith('删除')
  ) {
    return { options: [], allowRemove };
  }
  const options = trimmed
    .split(/\s*\/\s*/)
    .map((s) => s.trim())
    .filter((s) => s && s.length <= 15);
  return { options, allowRemove };
}

function insertTrieWord(root, entry) {
  const rawWord = entry.word;
  if (!rawWord) return;
  const lowerWord = rawWord.toLowerCase();
  if (remoteBlockedSet[lowerWord]) return;

  let node = root;
  for (let k = 0; k < lowerWord.length; k++) {
    const ch = lowerWord[k];
    if (!node[ch]) {
      node[ch] = Object.create(null);
    }
    node = node[ch];
  }

  if (entry.forceOverride || !node.$end || LEVEL_WEIGHT[entry.level] > LEVEL_WEIGHT[node.$end.level]) {
    node.$end = {
      word: rawWord,
      categoryKey: entry.categoryKey,
      categoryName: entry.categoryName,
      level: entry.level,
      reason: entry.reason,
      suggest: entry.suggest,
      replaceOptions: entry.replaceOptions,
      allowRemove: entry.allowRemove
    };
  }
}

/**
 * 应用来自云端的增量词库补丁（支持动态加词与紧急屏蔽误杀词，自动重建内存 Trie 树）
 */
function applyRemotePatches(patchItems) {
  const added = [];
  const blocked = Object.create(null);

  if (Array.isArray(patchItems)) {
    for (let i = 0; i < patchItems.length; i++) {
      const p = patchItems[i];
      if (!p || !p.word) continue;
      const w = String(p.word).trim();
      if (!w) continue;

      if (p.action === 'remove') {
        blocked[w.toLowerCase()] = true;
      } else {
        const catKey = p.categoryKey || 'traffic_slang';
        const baseCat = CATEGORY_NAME_MAP[catKey] || {
          name: '云端更新词库',
          reason: '命中平台最新补充风控敏感词',
          level: 'high'
        };
        const level = ['high', 'medium', 'low'].includes(p.level) ? p.level : baseCat.level;
        const customSuggest = p.suggest || '';
        const parsed = parseReplaceOptions(customSuggest, catKey);

        added.push({
          word: w,
          categoryKey: catKey,
          categoryName: p.categoryName || baseCat.name,
          level,
          reason: p.reason || baseCat.reason,
          suggest: customSuggest || getDefaultSuggestion(catKey),
          replaceOptions: parsed.options,
          allowRemove: parsed.allowRemove,
          forceOverride: true
        });
      }
    }
  }

  remoteAddedItems = added;
  remoteBlockedSet = blocked;
  cachedTrieRoot = null; // 触发下次检测时惰性重建
}

/**
 * 构建 DFA Trie 树
 */
function getTrieRoot() {
  if (cachedTrieRoot) {
    return cachedTrieRoot;
  }
  const root = Object.create(null);

  // 1. 写入内置基础词库
  for (let i = 0; i < CATEGORIES.length; i++) {
    const cat = CATEGORIES[i];
    const words = cat.words || [];
    for (let j = 0; j < words.length; j++) {
      const rawWord = words[j];
      if (!rawWord) continue;
      const customSuggest = SUGGEST_MAP[rawWord] || '';
      const parsed = parseReplaceOptions(customSuggest, cat.key);
      insertTrieWord(root, {
        word: rawWord,
        categoryKey: cat.key,
        categoryName: cat.name,
        level: cat.level,
        reason: SLANG_EXPLAIN_MAP[rawWord] || cat.reason,
        suggest: customSuggest || getDefaultSuggestion(cat.key),
        replaceOptions: parsed.options,
        allowRemove: parsed.allowRemove,
        forceOverride: false
      });
    }
  }

  // 2. 叠加云端热更新新增词库
  for (let m = 0; m < remoteAddedItems.length; m++) {
    insertTrieWord(root, remoteAddedItems[m]);
  }

  cachedTrieRoot = root;
  return root;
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
        suggest: lastMatch.suggest,
        replaceOptions: lastMatch.replaceOptions,
        allowRemove: lastMatch.allowRemove
      });
      i = lastEndIndex - 1;
    }
  }

  return matches;
}

/**
 * 动态变体与数字承诺正则引擎
 */
function scanByRegexRules(text) {
  const regexRules = [
    {
      pattern: /(?:(?:[加➕＋私戳留滴找]\s*(?:我|俺|个|下)?\s*(?:[vV薇威微徽]\s*[信xX号❤️💚💬]?|[wW][xX]|[wW]e[cC]hat|绿泡泡|地球号)|(?:[vV薇威微徽]\s*[信xX号❤️💚💬]|绿泡泡|地球号|企鹅号|扣扣号?))(?:\s*[:：号是]?\s*[a-zA-Z0-9_-]{4,24})?|(?:[vV][xX]|[wW][xX]|[wW]e[cC]hat|[qQ]{2})\s*[:：号]?\s*[a-zA-Z0-9_-]{5,24})/g,
      categoryKey: 'traffic_slang',
      categoryName: '站外导流黑话',
      level: 'high',
      reason: '含微信号/QQ 或谐音引流暗语（如绿泡泡/加V等），极易触发限流或禁言',
      suggest: '直接删除引流暗语及账号串',
      allowRemove: true
    },
    {
      pattern: /[a-zA-Z0-9._-]+(?:@|\s*艾特\s*)[a-zA-Z0-9_-]+(?:\.|\s*点\s*)(?:com|cn|net)/gi,
      categoryKey: 'traffic_slang',
      categoryName: '邮箱导流',
      level: 'high',
      reason: '正文留邮箱或“艾特”谐音邮箱会被识别为站外私域引流',
      suggest: '移除邮箱地址',
      allowRemove: true
    },
    {
      pattern: /(1[3-9]\d[\s.-]{0,2}\d{4}[\s.-]{0,2}\d{4})/g,
      boundaryDigitCheck: true,
      categoryKey: 'traffic_slang',
      categoryName: '手机号码',
      level: 'high',
      reason: '出现连续手机号数字会被判定为站外导流营销',
      suggest: '移除手机号码',
      allowRemove: true
    },
    {
      pattern: /(?:https?:\/\/|www\.)[a-zA-Z0-9][-a-zA-Z0-9]{0,62}(?:\.[a-zA-Z0-9][-a-zA-Z0-9]{0,62})+(?:\/[^\s，。！？、）)]*)?/gi,
      categoryKey: 'traffic_slang',
      categoryName: '站外链接',
      level: 'high',
      reason: '非报备笔记附带外部链接会被直接拦截或仅自己可见',
      suggest: '删除外部链接网址',
      allowRemove: true
    },
    {
      pattern: /(?:[一二三四五六七八九十百\d]+\s*[天周月]|半个月|一个月|一周)\s*(?:暴瘦|狂瘦|瘦了?|掉秤|减重|甩肉)\s*[一二三四五六七八九十百\d]+\s*(?:斤|kg|KG|公斤)/g,
      categoryKey: 'beauty_health_warn',
      categoryName: '减肥量化承诺',
      level: 'high',
      reason: '具体时间+减重斤数属于平台严查的减肥功效夸大表述',
      suggest: '改为不带具体斤数承诺的运动饮食打卡记录'
    },
    {
      pattern: /[1-9一二三四五六七]\s*天\s*(?:彻底|快速|迅速|立刻)?\s*(?:美白|变白|祛斑|淡斑|祛痘|去黑头|去眼袋|淡纹|换肤|生发)/g,
      categoryKey: 'beauty_health_warn',
      categoryName: '速效时间承诺',
      level: 'medium',
      reason: '短期天数搭配显著功效宣称易被判为夸大虚假宣传',
      suggest: '改为“坚持使用一段时间后状态有所改善”'
    },
    {
      pattern: /(?:日入|日赚|月入|月赚|周入|躺赚)\s*(?:过|超)?\s*(?:\d+\s*[wW万千百➕+]+|[一二三四五六七八九十]+\s*[万千百])/g,
      categoryKey: 'finance_superstition',
      categoryName: '收益数字诱导',
      level: 'medium',
      reason: '具体日入/月入金额承诺易触发副业导流与反诈风控限流',
      suggest: '弱化具体金额，改为技能方法与经验复盘'
    },
    {
      pattern: /(?:100\s*%|百分百)\s*(?:有效|纯天然|成功|正品|治愈|美白|瘦身|无添加|不反弹|不过敏)/g,
      categoryKey: 'ad_extreme',
      categoryName: '绝对化承诺',
      level: 'high',
      reason: '100% 搭配功效或安全保证属于广告法高危绝对化用语',
      suggest: '亲测有改善 / 体验感明显',
      replaceOptions: ['亲测有改善', '体验感明显']
    }
  ];

  const matches = [];

  for (let r = 0; r < regexRules.length; r++) {
    const rule = regexRules[r];
    rule.pattern.lastIndex = 0;
    let m;
    while ((m = rule.pattern.exec(text)) !== null) {
      const matchedStr = m[0];
      if (remoteBlockedSet[matchedStr.toLowerCase()]) {
        continue;
      }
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
        reason: SLANG_EXPLAIN_MAP[matchedStr] || rule.reason,
        suggest: rule.suggest,
        replaceOptions: rule.replaceOptions || [],
        allowRemove: Boolean(rule.allowRemove)
      });
    }
  }

  return matches;
}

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

    if (curr.start >= prev.end) {
      resolved.push(curr);
      continue;
    }

    const currWeight = LEVEL_WEIGHT[curr.level];
    const prevWeight = LEVEL_WEIGHT[prev.level];

    if (currWeight > prevWeight && curr.end > prev.end) {
      resolved[resolved.length - 1] = curr;
    } else if (currWeight === prevWeight && curr.end > prev.end && curr.categoryKey === prev.categoryKey) {
      prev.end = curr.end;
      prev.matchedText = prev._sourceText ? prev._sourceText.slice(prev.start, curr.end) : prev.matchedText;
    }
  }

  return resolved;
}

function detectCompliance(content) {
  const startTime = Date.now();
  const text = typeof content === 'string' ? content : '';

  if (!text.trim()) {
    return {
      statusText: '请输入待检测内容',
      statusLevel: 'safe',
      elapsedMs: 0,
      charCount: 0,
      counts: { total: 0, high: 0, medium: 0, low: 0 },
      segments: [],
      uniqueHits: []
    };
  }

  const allRaw = scanByDFA(text).concat(scanByRegexRules(text));
  for (let i = 0; i < allRaw.length; i++) {
    allRaw[i]._sourceText = text;
  }
  const finalMatches = mergeMatches(allRaw);

  const segments = [];
  let cursor = 0;
  const counts = { total: finalMatches.length, high: 0, medium: 0, low: 0 };
  const uniqueMap = Object.create(null);

  for (let i = 0; i < finalMatches.length; i++) {
    const hit = finalMatches[i];
    const actualText = text.slice(hit.start, hit.end);

    if (hit.start > cursor) {
      segments.push({
        id: 'seg_p_' + i + '_' + cursor,
        text: text.slice(cursor, hit.start),
        isHit: false
      });
    }

    counts[hit.level] = (counts[hit.level] || 0) + 1;
    const meta = LEVEL_META[hit.level];
    const hitReason = SLANG_EXPLAIN_MAP[actualText] || hit.reason;

    segments.push({
      id: 'seg_h_' + i + '_' + hit.start,
      text: actualText,
      isHit: true,
      level: hit.level,
      levelLabel: meta.label,
      highlightClass: meta.highlightClass,
      categoryName: hit.categoryName,
      reason: hitReason,
      suggest: hit.suggest
    });

    const uniqueKey = hit.level + '::' + actualText.toLowerCase();
    if (!uniqueMap[uniqueKey]) {
      uniqueMap[uniqueKey] = {
        word: actualText,
        count: 1,
        level: hit.level,
        levelLabel: meta.label,
        badgeClass: meta.badgeClass,
        categoryName: hit.categoryName,
        reason: hitReason,
        suggest: hit.suggest,
        replaceOptions: hit.replaceOptions || [],
        allowRemove: Boolean(hit.allowRemove)
      };
    } else {
      uniqueMap[uniqueKey].count += 1;
    }

    cursor = hit.end;
  }

  if (cursor < text.length) {
    segments.push({
      id: 'seg_t_' + cursor,
      text: text.slice(cursor),
      isHit: false
    });
  }

  const uniqueHits = Object.keys(uniqueMap)
    .map((k) => uniqueMap[k])
    .sort((a, b) => {
      const diff = LEVEL_WEIGHT[b.level] - LEVEL_WEIGHT[a.level];
      return diff !== 0 ? diff : b.count - a.count;
    });

  let statusLevel = 'safe';
  let statusText = '未发现违禁与导流敏感词';
  if (counts.high > 0) {
    statusLevel = 'danger';
    statusText = `检出 ${counts.high} 处高危词，建议修改`;
  } else if (counts.medium > 0) {
    statusLevel = 'warning';
    statusText = `检出 ${counts.medium} 处预警词，建议优化`;
  } else if (counts.low > 0) {
    statusLevel = 'notice';
    statusText = `含 ${counts.low} 处谨慎词，风险较低`;
  }

  return {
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
  detectCompliance,
  applyRemotePatches
};
