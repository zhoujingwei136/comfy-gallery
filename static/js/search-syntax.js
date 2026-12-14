/* 搜索语法解析与匹配：field:value、field>=value、-field:value 与普通关键词 */

const FIELD_ALIASES = {
  name: 'name',
  file: 'name',
  filename: 'name',
  prompt: 'prompt',
  positive: 'prompt',
  pos: 'prompt',
  negative: 'negative',
  neg: 'negative',
  model: 'model',
  sampler: 'sampler',
  scheduler: 'scheduler',
  step: 'steps',
  steps: 'steps',
  cfg: 'cfg',
  denoise: 'denoise',
  seed: 'seed',
  tag: 'tag',
  lora: 'lora',
  rating: 'rating',
  stars: 'rating',
  fav: 'fav',
  favorite: 'fav',
  orient: 'orient',
};

export const FIELD_LABELS = {
  name: '文件名',
  prompt: '正向词',
  negative: '负向词',
  model: '模型',
  sampler: '采样器',
  scheduler: '调度器',
  steps: '步数',
  cfg: 'CFG',
  denoise: '降噪',
  seed: '种子',
  tag: '标签',
  lora: 'LoRA',
  rating: '评分',
  fav: '收藏',
  orient: '方向',
};

const NUMERIC_FIELDS = new Set(['steps', 'cfg', 'denoise', 'rating']);

function readTokens(input) {
  const raw = String(input || '');
  const tokens = [];
  const length = raw.length;
  let i = 0;
  while (i < length) {
    while (i < length && /\s/.test(raw[i])) i += 1;
    if (i >= length) break;
    const start = i;
    let text = '';
    while (i < length && !/\s/.test(raw[i])) {
      const ch = raw[i];
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i += 1;
        while (i < length && raw[i] !== quote) {
          if (raw[i] === '\\' && i + 1 < length) {
            text += raw[i + 1];
            i += 2;
          } else {
            text += raw[i];
            i += 1;
          }
        }
        if (i < length && raw[i] === quote) i += 1;
      } else {
        text += ch;
        i += 1;
      }
    }
    tokens.push({ raw: raw.slice(start, i), text, start, end: i });
  }
  return tokens;
}

export function parseSearchQuery(input) {
  const tokens = [];
  for (const token of readTokens(input)) {
    const match = token.text.match(/^(-)?([A-Za-z][A-Za-z0-9_-]*)(>=|<=|>|<|:)([\s\S]+)$/);
    const field = match ? FIELD_ALIASES[match[2].toLowerCase()] : null;
    if (match && field) {
      tokens.push({
        type: 'field',
        field,
        op: match[3],
        value: match[4].trim(),
        negate: !!match[1],
        raw: token.raw,
        start: token.start,
        end: token.end,
      });
      continue;
    }
    if (token.text.startsWith('-') && token.text.length > 1) {
      tokens.push({
        type: 'text',
        value: token.text.slice(1).toLowerCase(),
        negate: true,
        raw: token.raw,
        start: token.start,
        end: token.end,
      });
    } else if (token.text) {
      tokens.push({
        type: 'text',
        value: token.text.toLowerCase(),
        negate: false,
        raw: token.raw,
        start: token.start,
        end: token.end,
      });
    }
  }
  return tokens;
}

function includesFold(haystack, needle) {
  return String(haystack || '').toLowerCase().includes(needle.toLowerCase());
}

function compareNumber(actual, target, op) {
  const a = Number(actual);
  if (actual === null || actual === undefined || !Number.isFinite(a) || !Number.isFinite(target)) return false;
  if (op === '>') return a > target;
  if (op === '>=') return a >= target;
  if (op === '<') return a < target;
  if (op === '<=') return a <= target;
  return a === target;
}

function matchOrient(img, value) {
  const ratio = (img.width || 1) / (img.height || 1);
  const v = value.toLowerCase();
  if (['portrait', '竖', '竖图'].includes(v)) return ratio < 0.95;
  if (['landscape', '横', '横图'].includes(v)) return ratio > 1.05;
  if (['square', '方形', '近似方形'].includes(v)) return ratio >= 0.95 && ratio <= 1.05;
  return false;
}

function matchField(img, token) {
  const { field, op, value } = token;
  if (field === 'name') return includesFold(img.name, value);
  if (field === 'prompt') return includesFold(img.positive, value);
  if (field === 'negative') return includesFold(img.negative, value);
  if (field === 'model') return includesFold(img.model, value);
  if (field === 'sampler') return includesFold(img.sampler, value);
  if (field === 'scheduler') return includesFold(img.scheduler, value);
  if (field === 'seed') return String(img.seed || '') !== '' && includesFold(img.seed, value);
  if (field === 'lora') {
    return (img.loras || []).some((lora) => includesFold(lora && lora.name, value));
  }
  if (field === 'tag') {
    return (img.tags || []).some((tag) => includesFold(tag, value));
  }
  if (field === 'fav') {
    const v = value.toLowerCase();
    if (['0', 'false', 'no', 'n', 'off', '否'].includes(v)) return !img.favorite;
    if (['1', 'true', 'yes', 'y', 'on', '是'].includes(v)) return !!img.favorite;
    return !!img.favorite;
  }
  if (field === 'orient') return matchOrient(img, value);
  if (field === 'rating') {
    const v = value.toLowerCase();
    const rating = Number(img.rating) || 0;
    if (['unrated', 'none', '无', '未评分'].includes(v)) return rating === 0;
    return compareNumber(rating, Number(value), op);
  }
  if (NUMERIC_FIELDS.has(field)) {
    return compareNumber(img[field], Number(value), op);
  }
  return false;
}

export function matchSearchToken(img, token, inPrompt = false) {
  let hit = false;
  if (token.type === 'text') {
    hit = includesFold(img.name, token.value);
    if (!hit && inPrompt) {
      hit = includesFold(img.positive, token.value) || includesFold(img.negative, token.value);
    }
  } else {
    hit = matchField(img, token);
  }
  return token.negate ? !hit : hit;
}

export function matchSearchQuery(img, tokens, inPrompt = false) {
  for (const token of tokens) {
    if (!matchSearchToken(img, token, inPrompt)) return false;
  }
  return true;
}

export function describeSearchToken(token) {
  if (token.type === 'text') {
    return token.negate ? `排除「${token.value}」` : token.value;
  }
  const label = FIELD_LABELS[token.field] || token.field;
  const op = token.op === ':' ? ':' : ` ${token.op} `;
  const text = `${label}${op}${token.value}`;
  return token.negate ? `排除 ${text}` : text;
}
