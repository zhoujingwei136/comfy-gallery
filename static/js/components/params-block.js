/* 生成参数块组件：折叠时只显示核心参数，展开后显示全部并固定高度滚动 */

import { Component, h } from './base.js';

export class ParamsBlock extends Component {
  constructor({ heading = '生成参数' } = {}) {
    super();
    this.heading = heading;
    this.expanded = false;
    this.rows = [];
    this._grid = null;
    this._body = null;
    this._toggle = null;
    this._animTimer = 0;
  }

  render() {
    this._grid = h('dl', { class: 'kv-grid' });
    this._body = h('div', { class: 'params-body' }, this._grid);
    this._toggle = h('button', {
      type: 'button',
      class: 'prompt-toggle hidden',
      'aria-expanded': 'false',
      text: '展开全部',
      on: { click: () => this._toggleAnimated() },
    });

    return h('div', { class: 'params-block' },
      h('div', { class: 'prompt-head' },
        this.heading ? h('h3', { text: this.heading }) : null,
        h('div', { class: 'prompt-tools' }, this._toggle)
      ),
      this._body
    );
  }

  onDestroy() {
    clearTimeout(this._animTimer);
    this._animTimer = 0;
  }

  _cancelAnimation() {
    clearTimeout(this._animTimer);
    this._animTimer = 0;
    if (this._body) this._body.style.maxHeight = '';
    this.el?.classList.remove('animating');
  }

  _hasCore() {
    return this.rows.some((row) => row.core);
  }

  _hasExtras() {
    return this._hasCore() && this.rows.some((row) => !row.core);
  }

  _showAll() {
    return this.expanded || !this._hasCore();
  }

  _renderRows() {
    if (!this._grid) return;
    this._grid.innerHTML = '';
    const showAll = this._showAll();
    for (const row of this.rows) {
      if (!showAll && !row.core) continue;
      const dd = h('dd', { class: row.mono ? 'mono' : null, text: row.value });
      if (row.diff) dd.classList.add('diff');
      this._grid.append(h('dt', { text: row.label }), dd);
    }
  }

  _applyExpanded() {
    const canExpand = this._hasExtras();
    this.el?.classList.toggle('expanded', this.expanded && canExpand);
    this.el?.classList.toggle('can-expand', canExpand);
    if (!this._toggle) return;
    this._toggle.classList.toggle('hidden', !canExpand);
    this._toggle.setAttribute('aria-expanded', this.expanded && canExpand ? 'true' : 'false');
    this._toggle.textContent = this.expanded && canExpand ? '收起' : '展开全部';
  }

  setRows(rows, { keepExpanded = false } = {}) {
    this._cancelAnimation();
    this.rows = Array.isArray(rows) ? rows : [];
    if (!keepExpanded) this.expanded = false;
    this._renderRows();
    this._applyExpanded();
    if (this._body) this._body.scrollTop = 0;
  }

  setExpanded(expanded) {
    this._cancelAnimation();
    this.expanded = !!expanded;
    this._renderRows();
    this._applyExpanded();
    if (this._body) this._body.scrollTop = 0;
  }

  resetExpansion() {
    this._cancelAnimation();
    this.expanded = false;
    this._renderRows();
    this._applyExpanded();
    if (this._body) this._body.scrollTop = 0;
  }

  /* 只有用户点击切换时才播放高度过渡；编程式更新直接到位 */
  _toggleAnimated() {
    if (!this._hasExtras()) return;
    const body = this._body;
    if (!body || !this.el) {
      this.setExpanded(!this.expanded);
      return;
    }
    this._cancelAnimation();
    const startHeight = body.getBoundingClientRect().height;
    this.el.classList.add('animating');
    body.style.maxHeight = `${startHeight}px`;
    void body.offsetHeight;

    this.expanded = !this.expanded;
    this._renderRows();
    this._applyExpanded();
    const contentHeight = body.scrollHeight;
    const target = this.expanded ? Math.min(contentHeight, 240) : contentHeight;
    body.style.maxHeight = `${target}px`;

    this._animTimer = setTimeout(() => {
      this._animTimer = 0;
      if (this._body) this._body.style.maxHeight = '';
      this.el?.classList.remove('animating');
    }, 240);
  }
}
