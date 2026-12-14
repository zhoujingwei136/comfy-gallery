/* 提示词块组件：可折叠、固定高度滚动，对比模式下支持词级差异高亮 */

import { Component, h } from './base.js';
import { copyText } from '../dom.js';

let segmenter;

function tokenize(text) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      if (!segmenter) segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
      return Array.from(segmenter.segment(text), (item) => item.segment);
    } catch { /* 回退到正则分词 */ }
  }
  return text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+/gu) || [];
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/* 返回 ownTokens 中没有与 otherTokens 匹配的标记（用于高亮本侧独有的词） */
function diffMarks(ownTokens, otherTokens) {
  const n = ownTokens.length;
  const m = otherTokens.length;
  if (!n) return [];
  const marks = new Array(n).fill(false);
  if (!m) {
    for (let i = 0; i < n; i++) marks[i] = !/^\s+$/.test(ownTokens[i]);
    return marks;
  }

  const a = ownTokens.map((t) => t.toLowerCase());
  const b = otherTokens.map((t) => t.toLowerCase());

  // 超长提示词退化为集合比较，避免 DP 表过大
  if (n * m > 400000) {
    const set = new Set(b);
    for (let i = 0; i < n; i++) marks[i] = !/^\s+$/.test(ownTokens[i]) && !set.has(a[i]);
    return marks;
  }

  const rows = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i];
    const next = rows[i + 1];
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? next[j + 1] + 1 : Math.max(next[j], row[j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (rows[i + 1][j] >= rows[i][j + 1]) {
      marks[i] = true;
      i += 1;
    } else {
      j += 1;
    }
  }
  while (i < n) {
    marks[i] = true;
    i += 1;
  }
  for (let k = 0; k < n; k++) {
    if (/^\s+$/.test(ownTokens[k])) marks[k] = false;
  }
  return marks;
}

export class PromptBlock extends Component {
  constructor({ kind = 'positive', label = '正向提示词', text = '', id = '' } = {}) {
    super({ kind, label });
    this.kind = kind;
    this.label = label;
    this.initialText = text;
    this.id = id;
    this.expanded = false;
    this.text = '';
    this._diff = null;
    this._pre = null;
    this._toggle = null;
    this._animTimer = 0;
  }

  render() {
    this._pre = h('pre', {
      class: `prompt ${this.kind}`,
      id: this.id || null,
      dataset: { text: '' },
    });

    this._toggle = h('button', {
      type: 'button',
      class: 'prompt-toggle hidden',
      'aria-expanded': 'false',
      text: '展开全部',
      on: { click: () => this._toggleAnimated() },
    });

    const copyBtn = h('button', {
      type: 'button',
      class: 'copy-btn',
      text: '复制',
      on: { click: () => copyText(this._pre.dataset.text || this._pre.textContent || '') },
    });

    const head = h('div', { class: 'prompt-head' },
      h('h3', { text: this.label }),
      h('div', { class: 'prompt-tools' }, copyBtn, this._toggle)
    );

    return h('div', { class: 'prompt-block', dataset: { kind: this.kind } }, head, this._pre);
  }

  onMount() {
    if (this.initialText) this.setText(this.initialText);
  }

  onDestroy() {
    clearTimeout(this._animTimer);
    this._animTimer = 0;
  }

  _cancelAnimation() {
    clearTimeout(this._animTimer);
    this._animTimer = 0;
    this.el?.classList.remove('animating');
  }

  /* 只有用户点击切换时才播放高度过渡；编程式更新直接到位 */
  _toggleAnimated() {
    if (!this.el) {
      this.setExpanded(!this.expanded);
      return;
    }
    clearTimeout(this._animTimer);
    this.el.classList.add('animating');
    this.setExpanded(!this.expanded);
    this._animTimer = setTimeout(() => {
      this._animTimer = 0;
      this.el?.classList.remove('animating');
    }, 240);
  }

  _applyExpanded() {
    this.el?.classList.toggle('expanded', this.expanded);
    if (!this._toggle) return;
    this._toggle.setAttribute('aria-expanded', this.expanded ? 'true' : 'false');
    this._toggle.textContent = this.expanded ? '收起' : '展开全部';
  }

  setExpanded(expanded) {
    this.expanded = !!expanded;
    this._applyExpanded();
    if (this._pre) this._pre.scrollTop = 0;
  }

  resetExpansion() {
    this._cancelAnimation();
    this.expanded = false;
    this._applyExpanded();
    if (this._pre) this._pre.scrollTop = 0;
  }

  _renderPlain() {
    if (!this._pre) return;
    this._pre.textContent = this.text || '';
    this._pre.dataset.text = this.text || '';
    this._pre.scrollTop = 0;
  }

  _renderDiff(side) {
    if (!this._pre || !this._diff) return;
    const ownTokens = tokenize(this.text || '');
    const otherTokens = tokenize(this._diff.otherText || '');
    const marks = diffMarks(ownTokens, otherTokens);
    const frag = document.createDocumentFragment();
    let buffer = '';
    const flush = () => {
      if (buffer) {
        frag.append(document.createTextNode(buffer));
        buffer = '';
      }
    };
    ownTokens.forEach((token, index) => {
      if (!marks[index]) {
        buffer += token;
        return;
      }
      flush();
      frag.append(h('span', { class: `diff-token diff-${side}`, text: token }));
    });
    flush();
    this._pre.innerHTML = '';
    this._pre.append(frag);
    this._pre.dataset.text = this.text || '';
    this._pre.scrollTop = 0;
  }

  /**
   * 更新提示词文本。
   * keepExpanded=true 时保留用户的展开/收起选择（查看器切换图片时使用）。
   */
  setText(text, { keepExpanded = false } = {}) {
    this._cancelAnimation();
    const value = text || '';
    this.text = value;
    this._diff = null;
    if (!keepExpanded) this.expanded = false;
    if (!this._pre) return;

    this.el?.classList.remove('is-different');
    this._pre.textContent = value;
    this._pre.dataset.text = value;
    this._pre.scrollTop = 0;

    // 测量折叠高度时临时关闭过渡动画，测量后在当前帧内恢复展开状态
    this.el?.classList.add('measuring');
    this.el?.classList.remove('expanded');
    const hasText = !!value.trim();
    const overflow = hasText && this._pre.scrollHeight > this._pre.clientHeight + 2;
    this.el?.classList.toggle('can-expand', overflow);
    this._toggle?.classList.toggle('hidden', !overflow);
    this._applyExpanded();
    this.el?.classList.remove('measuring');
  }

  /**
   * 设置对比差异：otherText 为空时清除差异高亮。
   * side='a' 高亮 A 图独有的词，side='b' 高亮 B 图独有的词。
   */
  setDiff(otherText, side = 'a') {
    if (!this._pre) return;
    if (otherText === null || otherText === undefined) {
      this._diff = null;
      this.el?.classList.remove('is-different');
      this._renderPlain();
      return;
    }
    const other = String(otherText);
    if (normalizeText(this.text) === normalizeText(other)) {
      this._diff = null;
      this.el?.classList.remove('is-different');
      this._renderPlain();
      return;
    }
    this._diff = { otherText: other, side };
    this.el?.classList.add('is-different');
    this._renderDiff(side);
  }
}
