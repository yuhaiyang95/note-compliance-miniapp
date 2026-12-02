/**
 * 纯前端合规检测引擎：DFA (Trie) 最长匹配 + 动态模板/导流黑话正则引擎
 * 完全运行在小程序客户端本地，0 后端开销，毫秒级响应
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

const REMOVABLE_CATEGORIES = {
  traffic_slang: true,
  illegal_trade: true
};

let cachedTrieRoot = null;

function getDefaultSuggestion(categoryKey) {
  switch (categoryKey) {
    case 'traffic_slang':
      return '删除站外平台代称或私域引流话术';
    case 'illegal_trade':
      return '删除违规交易、仿品黑话或管控品描述';
    case 'ad_extreme':
      return '替换为客观描述或个人感受（如“很喜欢”、“常用款”）';
    case 'medical_beauty':
      return '改为日常护理感受（如“舒缓”、“改善状态”），避免医疗医美词';
    case 'health_diet':
      return '改为日常饮食运动记录，不宣称减肥或防病功效';
    case 'finance_sidehustle':
      return '弱化收益数字承诺，改为经验复盘或技能分享';
    case 'superstition_anxiety':
      return '删除算命改运等玄学断言，改为文化或心理话题交流';
    case 'exaggerated_false':
      return '弱化速效与绝对承诺，改为循序渐进的真实体验';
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
      if (!node.$end || LEVEL_WEIGHT[cat.level] > LEVEL_WEIGHT[node.$end.level]) {
        const customSuggest = SUGGEST_MAP[rawWord] || '';
        const suggest = customSuggest || getDefaultSuggestion(cat.key);
        const parsed = parseReplaceOptions(customSuggest, cat.key);
        const specificReason = SLANG_EXPLAIN_MAP[rawWord] || cat.reason;

        node.$end = {
          word: rawWord,
          categoryKey: cat.key,
          categoryName: cat.name,
          level: cat.level,
          reason: specificReason,
          suggest,
          replaceOptions: parsed.options,
          allowRemove: parsed.allowRemove
        };
      }
    }
  }

  cachedTrieRoot = root;
  return root;
}

/**
 * 扫描 DFA 词库命中项（最长匹配优先，支持跳过中间空格与零宽字符防拆词绕过）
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
 * 动态变体与数字承诺正则引擎（捕捉固定词库无法穷举的账号串、手机号、邮箱、动态数字夸大话术）
 */
function scanByRegexRules(text) {
  const regexRules = [
    {
      // 微信号 / 绿泡泡 / 企鹅号 + 后方跟随的账号串整句捕获
      pattern: /(?:(?:[加➕＋私戳留滴找]\s*(?:我|俺|个|下)?\s*(?:[vV薇威微徽]\s*[信xX号❤️💚💬]?|[wW][xX]|[wW]e[cC]hat|绿泡泡|地球号)|(?:[vV薇威微徽]\s*[信xX号❤️💚💬]|绿泡泡|地球号|企鹅号|扣扣号?))(?:\s*[:：号是]?\s*[a-zA-Z0-9_-]{4,24})?|(?:[vV][xX]|[wW][xX]|[wW]e[cC]hat|[qQ]{2})\s*[:：号]?\s*[a-zA-Z0-9_-]{5,24})/g,
      categoryKey: 'traffic_slang',
      categoryName: '站外导流黑话',
      level: 'high',
      reason: '含微信号/QQ 或谐音引流暗语（如绿泡泡/加V等），极易触发限流或禁言',
      suggest: '直接删除引流暗语及账号串',
      allowRemove: true
    },
    {
      // 邮箱地址及谐音邮箱（如 xxx@qq.com / 123456q艾特qq点com）
      pattern: /[a-zA-Z0-9._-]+(?:@|\s*艾特\s*)[a-zA-Z0-9_-]+(?:\.|\s*点\s*)(?:com|cn|net)/gi,
      categoryKey: 'traffic_slang',
      categoryName: '邮箱导流',
      level: 'high',
      reason: '正文留邮箱或“艾特”谐音邮箱会被识别为站外私域引流',
      suggest: '移除邮箱地址',
      allowRemove: true
    },
    {
      // 中国大陆 11 位手机号（兼容空格、短横线、点号分隔）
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
      // 外部网址链接
      pattern: /(?:https?:\/\/|www\.)[a-zA-Z0-9][-a-zA-Z0-9]{0,62}(?:\.[a-zA-Z0-9][-a-zA-Z0-9]{0,62})+(?:\/[^\s，。！？、）)]*)?/gi,
      categoryKey: 'traffic_slang',
      categoryName: '站外链接',
      level: 'high',
      reason: '非报备笔记附带外部链接会被直接拦截或仅自己可见',
      suggest: '删除外部链接网址',
      allowRemove: true
    },
    {
      // 动态减肥斤数承诺：如“7天瘦10斤”、“月瘦15斤”、“一周掉秤8斤”
      pattern: /(?:[一二三四五六七八九十百\d]+\s*[天周月]|半个月|一个月|一周)\s*(?:暴瘦|狂瘦|瘦了?|掉秤|减重|甩肉)\s*[一二三四五六七八九十百\d]+\s*(?:斤|kg|KG|公斤)/g,
      categoryKey: 'health_diet',
      categoryName: '减肥量化承诺',
      level: 'high',
      reason: '具体时间+减重斤数属于平台严查的减肥功效夸大表述',
      suggest: '改为不带具体斤数承诺的运动饮食打卡记录'
    },
    {
      // 动态速效护肤承诺：如“3天变白”、“5天淡斑”、“7天祛痘”
      pattern: /[1-9一二三四五六七]\s*天\s*(?:彻底|快速|迅速|立刻)?\s*(?:美白|变白|祛斑|淡斑|祛痘|去黑头|去眼袋|淡纹|换肤|生发)/g,
      categoryKey: 'exaggerated_false',
      categoryName: '速效时间承诺',
      level: 'medium',
      reason: '短期天数搭配显著功效宣称易被判为夸大虚假宣传',
      suggest: '改为“坚持使用一段时间后状态有所改善”'
    },
    {
      // 动态副业收益诱导：如“日入500+”、“月入3w+”、“日赚800”
      pattern: /(?:日入|日赚|月入|月赚|周入|躺赚)\s*(?:过|超)?\s*(?:\d+\s*[wW万千百➕+]+|[一二三四五六七八九十]+\s*[万千百])/g,
      categoryKey: 'finance_sidehustle',
      categoryName: '收益数字诱导',
      level: 'medium',
      reason: '具体日入/月入金额承诺易触发副业导流与反诈风控限流',
      suggest: '弱化具体金额，改为技能方法与经验复盘'
    },
    {
      // 100% 绝对化功效承诺变体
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

/**
 * 合并并消解重叠区间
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

/**
 * 执行完整合规检测
 */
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
  detectCompliance
};
