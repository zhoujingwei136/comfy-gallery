/* 图片对比视图组件：只负责并排展示两张图片及其元数据 */

import { h } from './base.js';
import { Overlay } from './overlay.js';
import { MetadataView } from './metadata-view.js';
import { imageURL, downloadURL } from '../dom.js';

export class CompareView extends Overlay {
  constructor(props = {}) {
    super({
      bodyClass: 'compare-open',
      onEscape: () => props.onClose?.(),
    });
    this.callbacks = props;
    this.pair = null;
    this.body = null;
    this._columns = [];
  }

  render() {
    const topbar = h('div', { class: 'compare-topbar' },
      h('span', { class: 'compare-title', text: '图片对比' }),
      h('span', { class: 'compare-legend' },
        h('span', { class: 'legend-item' }, h('i', { class: 'legend-dot dot-a' }), 'A 独有'),
        h('span', { class: 'legend-item' }, h('i', { class: 'legend-dot dot-b' }), 'B 独有')
      ),
      h('button', {
        id: 'compareSwap',
        type: 'button',
        class: 'ghost-btn',
        title: '交换左右位置',
        text: '⇄ 交换',
        on: { click: () => this.swap() },
      }),
      h('button', {
        id: 'compareReselect',
        type: 'button',
        class: 'ghost-btn',
        title: '重新选择两张图片',
        text: '重新选择',
        on: { click: () => this.callbacks.onReselect?.() },
      }),
      h('button', {
        id: 'compareClose',
        type: 'button',
        class: 'icon-btn compare-close',
        title: '关闭（Esc）',
        'aria-label': '关闭对比',
        text: '✕',
        on: { click: () => (this.callbacks.onClose ? this.callbacks.onClose() : this.close()) },
      })
    );
    this.body = h('div', { id: 'compareBody', class: 'compare-body' });
    return h('div', {
      id: 'compareView',
      class: 'compare-view hidden',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '图片对比',
    }, topbar, this.body);
  }

  open(a, b) {
    this.pair = [a, b];
    super.open();
    this._renderColumns();
  }

  close() {
    if (!this.isOpen()) return;
    super.close();
    this._clearColumns();
    this.pair = null;
  }

  swap() {
    if (!this.pair) return;
    this.pair = [this.pair[1], this.pair[0]];
    this._renderColumns();
  }

  onDestroy() {
    this._clearColumns();
  }

  _clearColumns() {
    for (const item of this._columns) item.metadata?.destroy();
    this._columns = [];
    if (this.body) this.body.innerHTML = '';
  }

  _buildColumn(img, other, letter) {
    const openImage = () => this.callbacks.onOpenImage?.(img);

    const head = h('div', { class: 'compare-col-head' },
      h('span', { class: 'compare-letter', text: letter }),
      h('span', { class: 'compare-name', title: img.name, text: img.file }),
      h('button', {
        type: 'button',
        class: 'ghost-btn',
        title: '在查看器中打开',
        text: '查看大图',
        on: { click: openImage },
      }),
      h('a', {
        class: 'ghost-btn download-link',
        href: downloadURL(img),
        download: img.file,
        title: '下载原图',
        text: '下载',
      })
    );

    const pane = h('button', {
      type: 'button',
      class: 'compare-pane',
      title: '在查看器中打开',
      'aria-label': `查看大图：${img.file}`,
      on: { click: openImage },
    }, h('img', {
      src: imageURL(img),
      alt: img.file,
      loading: 'eager',
      decoding: 'async',
    }));

    const metadata = new MetadataView({
      factHeading: '文件信息',
      paramHeading: '生成参数',
      expandPrompts: true,
      diffSide: letter === 'A' ? 'a' : 'b',
    });
    const col = h('article', { class: 'compare-col' }, head, pane);
    metadata.mount(col);
    return { col, metadata };
  }

  _renderColumns() {
    if (!this.pair || !this.body) return;
    this._clearColumns();
    const [a, b] = this.pair;
    const left = this._buildColumn(a, b, 'A');
    const right = this._buildColumn(b, a, 'B');
    this.body.append(left.col, right.col);
    this.body.scrollTop = 0;
    this._columns = [left, right];

    // 元素进入可见布局后再测量提示词是否需要“展开全部”
    left.metadata.setImage(a, b);
    right.metadata.setImage(b, a);
  }
}
