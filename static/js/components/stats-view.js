/* 图库统计浮层组件：汇总数量、磁盘占用、模型/标签/评分分布和月度趋势 */

import { h } from './base.js';
import { Overlay } from './overlay.js';
import { fmtSize } from '../dom.js';

function monthKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function buildStats(images) {
  const list = Array.isArray(images) ? images : [];
  let totalBytes = 0;
  let favorites = 0;
  let rated = 0;
  let ratingSum = 0;
  const ratings = [0, 0, 0, 0, 0, 0];
  const models = new Map();
  const dirs = new Map();
  const tags = new Map();
  let minMtime = Infinity;
  let maxMtime = -Infinity;

  for (const img of list) {
    const size = Number(img.size) || 0;
    totalBytes += size;
    if (img.favorite) favorites += 1;

    const rating = Math.max(0, Math.min(5, Math.round(Number(img.rating) || 0)));
    ratings[rating] += 1;
    if (rating > 0) {
      rated += 1;
      ratingSum += rating;
    }

    const model = img.model || '（无模型信息）';
    let m = models.get(model);
    if (!m) {
      m = { count: 0, bytes: 0 };
      models.set(model, m);
    }
    m.count += 1;
    m.bytes += size;

    const dir = img.dir && img.dir !== '.' ? img.dir : '（根目录）';
    let d = dirs.get(dir);
    if (!d) {
      d = { count: 0, bytes: 0 };
      dirs.set(dir, d);
    }
    d.count += 1;
    d.bytes += size;

    for (const tag of img.tags || []) tags.set(tag, (tags.get(tag) || 0) + 1);

    const t = Number(img.mtime) || 0;
    if (t > 0) {
      if (t < minMtime) minMtime = t;
      if (t > maxMtime) maxMtime = t;
    }
  }

  const monthCounts = new Map();
  for (const img of list) {
    if (!img.mtime) continue;
    const key = monthKey(img.mtime);
    monthCounts.set(key, (monthCounts.get(key) || 0) + 1);
  }
  const trend = [];
  const endMs = Number.isFinite(maxMtime) ? maxMtime : Date.now();
  const endDate = new Date(endMs);
  endDate.setDate(1);
  endDate.setHours(0, 0, 0, 0);
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(endDate.getFullYear(), endDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    trend.push({ key, label: `${d.getMonth() + 1}月`, count: monthCounts.get(key) || 0 });
  }

  const modelList = [...models.entries()]
    .map(([label, meta]) => ({ label, ...meta }))
    .sort((a, b) => b.count - a.count || b.bytes - a.bytes || a.label.localeCompare(b.label));
  const dirList = [...dirs.entries()]
    .map(([label, meta]) => ({ label, ...meta }))
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count || a.label.localeCompare(b.label));
  const tagList = [...tags.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));

  return {
    totalCount: list.length,
    totalBytes,
    favorites,
    rated,
    avgRating: rated ? ratingSum / rated : 0,
    ratings,
    models: modelList,
    dirs: dirList,
    tags: tagList,
    trend,
  };
}

export class StatsView extends Overlay {
  constructor(props = {}) {
    super({
      bodyClass: 'stats-open',
      onEscape: () => this.close(),
    });
    this.onClose = props.onClose || null;
    this._body = null;
    this._root = '';
  }

  render() {
    this._body = h('div', { class: 'stats-body' });
    const panel = h('div', { class: 'stats-panel', role: 'document' },
      h('div', { class: 'stats-head' },
        h('div', { class: 'stats-head-text' },
          h('h2', { text: '图库统计' }),
          h('span', { class: 'stats-root', id: 'statsRoot' })
        ),
        h('button', {
          type: 'button',
          class: 'icon-btn',
          title: '关闭（Esc）',
          'aria-label': '关闭统计',
          text: '✕',
          on: { click: () => this.close() },
        })
      ),
      this._body
    );
    return h('div', {
      id: 'statsView',
      class: 'stats-view hidden',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '图库统计',
      on: {
        click: (e) => {
          if (e.target === this.el) this.close();
        },
      },
    }, panel);
  }

  open(images, root = '') {
    this.setData(images, root);
    super.open();
  }

  setData(images, root = '') {
    this._root = root || '';
    this._stats = buildStats(images);
    this._render();
  }

  _render() {
    if (!this._body) return;
    const rootEl = this.$('#statsRoot');
    if (rootEl) {
      rootEl.textContent = this._root || '当前图片目录';
      rootEl.title = this._root || '';
    }
    this._body.innerHTML = '';
    const s = this._stats;
    if (!s) return;

    this._body.append(
      this._renderSummary(s),
      this._renderTrend(s),
      h('div', { class: 'stats-grid' },
        this._renderModels(s),
        this._renderRatings(s),
        this._renderTags(s),
        this._renderDirs(s)
      )
    );
  }

  _card(title, subtitle, content) {
    return h('section', { class: 'stat-card' },
      h('div', { class: 'stat-card-head' },
        h('h3', { text: title }),
        subtitle ? h('span', { class: 'stat-card-sub', text: subtitle }) : null
      ),
      content
    );
  }

  _renderSummary(s) {
    const avg = s.rated ? `均 ${s.avgRating.toFixed(1)} 星` : '暂无评分';
    const items = [
      ['图片总数', `${s.totalCount} 张`],
      ['总占用', fmtSize(s.totalBytes)],
      ['已收藏', `${s.favorites} 张`],
      ['已评分', `${s.rated} 张`, avg],
      ['模型', `${s.models.length} 个`],
      ['标签', `${s.tags.length} 个`],
    ];
    return h('div', { class: 'stats-summary' },
      ...items.map(([label, value, hint]) => h('div', { class: 'stat-metric' },
        h('span', { class: 'stat-metric-label', text: label }),
        h('strong', { class: 'stat-metric-value', text: value }),
        hint ? h('span', { class: 'stat-metric-hint', text: hint }) : null
      ))
    );
  }

  _renderTrend(s) {
    const max = Math.max(1, ...s.trend.map((x) => x.count));
    const total = s.trend.reduce((sum, x) => sum + x.count, 0);
    const chart = h('div', { class: 'trend-chart', role: 'img', 'aria-label': '最近 12 个月出图量' });
    for (const item of s.trend) {
      const pct = item.count ? Math.max(4, Math.round((item.count / max) * 100)) : 0;
      const col = h('div', { class: 'trend-col', title: `${item.key} · ${item.count} 张` },
        h('span', { class: 'trend-count', text: item.count ? String(item.count) : '' }),
        h('div', { class: 'trend-bar-wrap' },
          h('div', { class: 'trend-bar', style: { height: `${pct}%` } })
        ),
        h('span', { class: 'trend-label', text: item.label })
      );
      chart.append(col);
    }
    return this._card('出图趋势', `最近 12 个月 · 共 ${total} 张`, chart);
  }

  _barList(rows, { maxValue, formatValue }) {
    const max = Math.max(1, maxValue);
    const list = h('div', { class: 'stat-bars' });
    for (const row of rows) {
      const pct = Math.max(row.value > 0 ? 1.5 : 0, Math.round((row.value / max) * 100));
      list.append(h('div', { class: 'stat-row', title: `${row.label} · ${formatValue(row)}` },
        h('span', { class: 'stat-row-name', text: row.label }),
        h('span', { class: 'stat-row-track' },
          row.extra ? h('i', { class: 'stat-row-extra', style: { width: `${row.extraPct}%` } }) : null,
          h('i', { class: 'stat-row-fill', style: { width: `${pct}%` } })
        ),
        h('span', { class: 'stat-row-val', text: formatValue(row) })
      ));
    }
    return list;
  }

  _renderModels(s) {
    const top = s.models.slice(0, 8);
    const rest = s.models.slice(8);
    if (rest.length) {
      top.push({
        label: `其他 ${rest.length} 个模型`,
        count: rest.reduce((sum, x) => sum + x.count, 0),
        bytes: rest.reduce((sum, x) => sum + x.bytes, 0),
      });
    }
    if (!top.length) return this._card('模型分布', '', h('div', { class: 'stat-empty', text: '暂无模型信息' }));
    const max = Math.max(...top.map((x) => x.count));
    return this._card('模型分布', '按数量排序', this._barList(
      top.map((x) => ({ label: x.label, value: x.count, bytes: x.bytes })),
      {
        maxValue: max,
        formatValue: (row) => `${row.value} 张 · ${fmtSize(row.bytes)}`,
      }
    ));
  }

  _renderRatings(s) {
    const rows = [];
    for (let n = 5; n >= 1; n -= 1) {
      rows.push({ label: `${n} 星`, value: s.ratings[n] });
    }
    rows.push({ label: '未评分', value: s.ratings[0] });
    const max = Math.max(...rows.map((x) => x.value));
    return this._card('评分分布', s.favorites ? `已收藏 ${s.favorites} 张` : '', this._barList(rows, {
      maxValue: max,
      formatValue: (row) => `${row.value} 张`,
    }));
  }

  _renderTags(s) {
    if (!s.tags.length) return this._card('热门标签', '', h('div', { class: 'stat-empty', text: '还没有添加标签' }));
    const top = s.tags.slice(0, 10);
    return this._card('热门标签', `共 ${s.tags.length} 个标签`, this._barList(
      top.map((x) => ({ label: x.label, value: x.count })),
      {
        maxValue: Math.max(...top.map((x) => x.count)),
        formatValue: (row) => `${row.value} 张`,
      }
    ));
  }

  _renderDirs(s) {
    if (!s.dirs.length) return this._card('目录占用', '', h('div', { class: 'stat-empty', text: '暂无目录信息' }));
    const top = s.dirs.slice(0, 8);
    const rest = s.dirs.slice(8);
    if (rest.length) {
      top.push({
        label: `其他 ${rest.length} 个目录`,
        count: rest.reduce((sum, x) => sum + x.count, 0),
        bytes: rest.reduce((sum, x) => sum + x.bytes, 0),
      });
    }
    return this._card('目录占用', '按磁盘占用排序', this._barList(
      top.map((x) => ({ label: x.label, value: x.bytes, count: x.count })),
      {
        maxValue: Math.max(...top.map((x) => x.bytes)),
        formatValue: (row) => `${fmtSize(row.value)} · ${row.count} 张`,
      }
    ));
  }
}
