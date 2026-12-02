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
  high: { label: '高危', badgeClass: 'badge-high', highlightClass: 'hl-high' },
  medium: { label: '预警', badgeClass: 'badge-medium', highlightClass: 'hl-medium' },
  low: { label: '谨慎', badgeClass: 'badge-low', highlightClass: 'hl-low' }
};

let cachedTrieRoot = null;

function getDefaultSuggestion(categoryKey) {
  switch (categoryKey) {
    case 'ad_extreme':
      return '建议替换为客观描述或个人感受（如“很喜欢”、“常用款”）';
    case 'medical_claim':
      return '建议改为日常护理感受（如“舒缓”、“改善状态”），避免医疗字眼';
    case 'traffic_diversion':
      return '请删除站外联系方式或导流暗语，避免触发限流';
    case 'exaggerated_effect':
      return '建议弱化速效与绝对承诺，改为真实体验分享';
    case 'induce_interact':
      return '建议改为自然交流语气（如“欢迎评论区聊聊～”）';
    default:
      return '建议调整为更自然平实的表述';
  }
}

/**
 * 解析建议字符串为可一键点击替换的候选词数组
 */
function parseReplaceOptions(suggestText, categoryKey) {
  if (!suggestText) {
    return { options: [], allowRemove: categoryKey === 'traffic_diversion' };
  }
  const trimmed = suggestText.trim();
  if (
    trimmed.startsWith('（') ||
    trimmed.startsWith('(') ||
    trimmed.startsWith('请') ||
    trimmed.startsWith('建议')
  ) {
    return {
      options: [],
      allowRemove: categoryKey === 'traffic_diversion'
    };
  }
  const options = trimmed
    .split(/\s*\/\s*/)
    .map((s) => s.trim())
    .filter((s) => s && s.length <= 14);
  return {
    options,
    allowRemove: categoryKey === 'traffic_diversion'
  };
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
        const suggest = SUGGEST_MAP[rawWord] || getDefaultSuggestion(cat.key);
        const parsed = parseReplaceOptions(SUGGEST_MAP[rawWord] || '', cat.key);
        node.$end = {
          word: rawWord,
          categoryKey: cat.key,
          categoryName: cat.name,
          level: cat.level,
          reason: cat.reason,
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
 * 导流谐音变体、手机号、微信号、外链正则规则引擎
 */
function scanByRegexRules(text) {
  const regexRules = [
    {
      // 完整匹配微信号/谐音导流串：如 加我v信1281419236 / 加V：abc_888 / 私我微信88888 / vx: shop_99
      pattern: /(?:(?:[加➕＋私戳留滴找]\s*(?:我|俺|个|下)?\s*(?:[vV薇威微]\s*[信xX号❤️💚💬]?|[wW][xX]|[wW]e[cC]hat)|[vV薇威微]\s*[信xX号❤️💚💬])(?:\s*[:：号]?\s*[a-zA-Z0-9_-]{4,24})?|(?:[vV][xX]|[wW][xX]|[wW]e[cC]hat)\s*[:：号]?\s*[a-zA-Z0-9_-]{4,24})/g,
      categoryKey: 'traffic_diversion',
      categoryName: '站外导流',
      level: 'high',
      reason: '含微信号或谐音引流暗语，极易触发机器审核限流或禁言',
      suggest: '直接删除引流暗语及账号串',
      allowRemove: true
    },
    {
      // 中国大陆 11 位手机号（手动校验前后非数字边界）
      pattern: /(1[3-9]\d[\s-]{0,2}\d{4}[\s-]{0,2}\d{4})/g,
      boundaryDigitCheck: true,
      categoryKey: 'traffic_diversion',
      categoryName: '手机号码',
      level: 'high',
      reason: '出现连续手机号数字会被判定为站外导流营销',
      suggest: '移除手机号码',
      allowRemove: true
    },
    {
      // 外部网址链接
      pattern: /(?:https?:\/\/|www\.)[a-zA-Z0-9][-a-zA-Z0-9]{0,62}(?:\.[a-zA-Z0-9][-a-zA-Z0-9]{0,62})+(?:\/[^\s，。！？、）)]*)?/gi,
      categoryKey: 'traffic_diversion',
      categoryName: '站外链接',
      level: 'high',
      reason: '非报备笔记附带外部链接会被拦截或仅自己可见',
      suggest: '删除外部链接网址',
      allowRemove: true
    },
    {
      // 100% 绝对化数字承诺变体
      pattern: /100\s*%\s*(?:有效|纯天然|成功|正品|治愈|美白|瘦身|无添加)/g,
      categoryKey: 'ad_extreme',
      categoryName: '绝对化承诺',
      level: 'high',
      reason: '100% 搭配功效承诺属于广告法高危绝对化表述',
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
        reason: rule.reason,
        suggest: rule.suggest,
        replaceOptions: rule.replaceOptions || [],
        allowRemove: Boolean(rule.allowRemove)
      });
    }
  }

  return matches;
}

/**
 * 合并并消解重叠区间：同一起点或重叠时优先保留更高风险及覆盖范围更完整的匹配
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

    // 若重叠且等级更高，直接替换；若等级相同且覆盖更远（如“加v”与“v信1281419236”），合并为一个完整区间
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

    segments.push({
      id: 'seg_h_' + i + '_' + hit.start,
      text: actualText,
      isHit: true,
      level: hit.level,
      levelLabel: meta.label,
      highlightClass: meta.highlightClass,
      categoryName: hit.categoryName,
      reason: hit.reason,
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
        reason: hit.reason,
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
