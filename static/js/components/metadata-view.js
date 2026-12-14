/* 元数据面板组件：文件信息、生成参数、正负提示词；查看器和对比页共用 */

import { Component, h } from './base.js';
import { PromptBlock } from './prompt-block.js';
import { ParamsBlock } from './params-block.js';
import { fmtSize, fmtDate } from '../dom.js';

const FACT_DEFS = [
  ['文件名', (img) => img.file || '', { diff: false }],
  ['目录', (img) => (img.dir && img.dir !== '.' ? img.dir : '（根目录）')],
  ['分辨率', (img) => (img.width && img.height ? `${img.width} × ${img.height}` : '—')],
  ['大小', (img) => fmtSize(img.size)],
  ['生成时间', (img) => fmtDate(img.mtime)],
];

/* 核心参数排在最前，折叠时只显示带 core 标记的条目 */
const PARAM_DEFS = [
  ['模型', (img) => img.model || '', { core: true }],
  ['种子', (img) => (img.seed ? String(img.seed) : ''), { mono: true, core: true }],
  ['步数', (img) => (img.steps != null ? String(img.steps) : ''), { core: true }],
  ['采样器', (img) => img.sampler || '', { core: true }],
  ['调度器', (img) => img.scheduler || '', { core: true }],
  ['LoRA', (img) => (img.loras && img.loras.length ? img.loras.map((l) => l.name).join('\n') : '')],
  ['CFG', (img) => (img.cfg != null ? String(img.cfg) : '')],
  ['降噪', (img) => (img.denoise != null ? String(img.denoise) : '')],
  ['文本编码器', (img) => img.clip || ''],
  ['VAE', (img) => img.vae || ''],
  ['潜空间', (img) => (
    img.latent_w && img.latent_h && (img.latent_w !== img.width || img.latent_h !== img.height)
      ? `${img.latent_w} × ${img.latent_h}`
      : ''
  )],
];

function stringValue(def, img) {
  const raw = def[1](img);
  return raw === null || raw === undefined ? '' : String(raw);
}

function renderRows(grid, defs, img, other) {
  grid.innerHTML = '';
  let count = 0;

  for (const def of defs) {
    const [label, , opts = {}] = def;
    const va = stringValue(def, img);

    if (other) {
      const vb = stringValue(def, other);
      if (!va && !vb) continue;
      count += 1;
      const dd = h('dd', { class: opts.mono ? 'mono' : null, text: va || '—' });
      if (opts.diff !== false && va !== vb) dd.classList.add('diff');
      grid.append(h('dt', { text: label }), dd);
    } else {
      if (!va) continue;
      count += 1;
      grid.append(h('dt', { text: label }), h('dd', { class: opts.mono ? 'mono' : null, text: va }));
    }
  }
  return count;
}

function buildParamRows(img, other) {
  const rows = [];
  for (const def of PARAM_DEFS) {
    const [label, , opts = {}] = def;
    const va = stringValue(def, img);
    if (other) {
      const vb = stringValue(def, other);
      if (!va && !vb) continue;
      rows.push({
        label,
        value: va || '—',
        mono: !!opts.mono,
        diff: opts.diff !== false && va !== vb,
        core: !!opts.core,
      });
    } else {
      if (!va) continue;
      rows.push({
        label,
        value: va,
        mono: !!opts.mono,
        diff: false,
        core: !!opts.core,
      });
    }
  }
  return rows;
}

export class MetadataView extends Component {
  constructor({
    factHeading = null,
    paramHeading = '生成参数',
    promptIds = null,
    expandPrompts = false,
    diffSide = 'a',
  } = {}) {
    super();
    this.factHeading = factHeading;
    this.paramHeading = paramHeading;
    this.promptIds = promptIds || {};
    this.expandPrompts = expandPrompts;
    this.diffSide = diffSide;
    this.image = null;
    this.other = null;
    this._factsGrid = null;
    this._paramsSection = null;
    this._paramsMount = null;
    this._paramsBlock = null;
    this._promptSections = null;
    this._promptBlocks = null;
  }

  render() {
    this._factsGrid = h('dl', { class: 'kv-grid' });
    const factsSection = h('section', { class: 'info-section metadata-facts' },
      this.factHeading ? h('h3', { text: this.factHeading }) : null,
      this._factsGrid
    );

    this._paramsMount = h('div');
    this._paramsSection = h('section', { class: 'info-section metadata-params' },
      this._paramsMount
    );

    this._promptSections = {
      positive: h('section', { class: 'info-section metadata-prompt' }),
      negative: h('section', { class: 'info-section metadata-prompt' }),
    };

    return h('div', { class: 'metadata-view' },
      factsSection,
      this._paramsSection,
      this._promptSections.positive,
      this._promptSections.negative
    );
  }

  onMount() {
    this._paramsBlock = new ParamsBlock({ heading: this.paramHeading });
    this._paramsBlock.mount(this._paramsMount);
    this._promptBlocks = {
      positive: new PromptBlock({
        kind: 'positive',
        label: '正向提示词',
        id: this.promptIds.positive || '',
      }),
      negative: new PromptBlock({
        kind: 'negative',
        label: '负向提示词',
        id: this.promptIds.negative || '',
      }),
    };
    this._promptBlocks.positive.mount(this._promptSections.positive);
    this._promptBlocks.negative.mount(this._promptSections.negative);
    if (this.image) this.setImage(this.image, this.other);
  }

  onDestroy() {
    this._paramsBlock?.destroy();
    this._promptBlocks?.positive?.destroy();
    this._promptBlocks?.negative?.destroy();
  }

  resetExpansion() {
    this._paramsBlock?.resetExpansion();
    this._promptBlocks?.positive?.resetExpansion();
    this._promptBlocks?.negative?.resetExpansion();
  }

  setImage(img, other = null, { keepExpansion = false } = {}) {
    this.image = img;
    this.other = other || null;
    if (!this.el) return;

    renderRows(this._factsGrid, FACT_DEFS, img, this.other);
    const paramRows = buildParamRows(img, this.other);
    this._paramsSection.classList.toggle('hidden', paramRows.length === 0);
    this._paramsBlock.setRows(paramRows, {
      keepExpanded: this.expandPrompts ? false : keepExpansion,
    });
    if (this.expandPrompts) this._paramsBlock.setExpanded(true);

    const showPrompts = !!img.has_prompt;
    this._promptSections.positive.classList.toggle('hidden', !showPrompts);
    this._promptSections.negative.classList.toggle('hidden', !showPrompts);

    const posText = showPrompts ? (img.positive || '') : '';
    const negText = showPrompts ? (img.negative || '') : '';
    const { positive, negative } = this._promptBlocks;
    const keep = this.expandPrompts ? false : keepExpansion;
    positive.setText(posText, { keepExpanded: keep });
    negative.setText(negText, { keepExpanded: keep });
    if (this.expandPrompts) {
      positive.setExpanded(true);
      negative.setExpanded(true);
    }

    if (showPrompts && this.other) {
      positive.setDiff(this.other.positive || '', this.diffSide);
      negative.setDiff(this.other.negative || '', this.diffSide);
    } else {
      positive.setDiff(null);
      negative.setDiff(null);
    }
  }
}
