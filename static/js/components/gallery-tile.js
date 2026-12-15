/* 瀑布流图片卡片组件 */

import { Component, h } from './base.js';
import { fmtShortDateTime, thumbURL, aspectOf } from '../dom.js';

export class GalleryTile extends Component {
  constructor(img, {
    onOpen = null,
    onComparePick = null,
    onToggleFavorite = null,
    onSelect = null,
    showWorkspace = false,
  } = {}) {
    super();
    this.img = img;
    this.onOpen = onOpen;
    this.onComparePick = onComparePick;
    this.onToggleFavorite = onToggleFavorite;
    this.onSelect = onSelect;
    this.showWorkspace = showWorkspace;
    this._imgEl = null;
    this._mark = null;
    this._compareMark = null;
    this._favBtn = null;
  }

  get aspect() {
    return aspectOf(this.img);
  }

  render() {
    const img = this.img;

    this._imgEl = h('img', {
      alt: '',
      loading: 'lazy',
      decoding: 'async',
      src: thumbURL(img),
    });
    if (this._imgEl.complete && this._imgEl.naturalWidth) this._imgEl.classList.add('loaded');
    else this.on(this._imgEl, 'load', () => this._imgEl.classList.add('loaded'), { once: true });
    this.on(this._imgEl, 'error', () => {
      this._imgEl.classList.add('loaded');
      this._imgEl.style.opacity = '0.15';
    });

    const overlayName = this.showWorkspace && img.wsName
      ? `${img.wsName} · ${img.file}`
      : img.file;
    const overlay = h('div', { class: 'overlay' },
      h('span', { class: 'name', text: overlayName }),
      h('span', { class: 'date', text: fmtShortDateTime(img.mtime) })
    );

    let badgeText = img.width && img.height ? `${img.width} × ${img.height}` : '';
    if (!img.has_prompt) badgeText = '无生成信息';
    const badge = h('span', { class: 'badge', text: badgeText });

    this._mark = h('span', { class: 'tile-mark hidden' });
    this._compareMark = h('span', { class: 'compare-mark hidden', 'aria-hidden': 'true' });
    this._selectMark = h('span', { class: 'select-mark', 'aria-hidden': 'true' });
    this._favBtn = h('button', {
      type: 'button',
      class: 'tile-fav-btn',
      title: '收藏',
      'aria-label': `收藏 ${img.file}`,
      'aria-pressed': 'false',
      text: '♥',
      on: {
        click: (e) => {
          e.stopPropagation();
          this.onToggleFavorite?.(this.img);
        },
      },
    });
    this._renderMark();

    return h('div', {
      class: 'tile',
      role: 'button',
      tabindex: '0',
      'aria-label': img.name,
      on: {
        click: () => this._handleClick(),
        keydown: (e) => this._handleKeydown(e),
      },
    }, this._imgEl, overlay, badge, this._mark, this._compareMark, this._selectMark, this._favBtn);
  }

  _handleClick() {
    if (document.body.classList.contains('selection-mode')) this.onSelect?.(this.img);
    else if (document.body.classList.contains('compare-mode')) this.onComparePick?.(this.img);
    else this.onOpen?.(this.img);
  }

  _handleKeydown(e) {
    if (e.target !== this.el) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this._handleClick();
    }
  }

  _renderFavButton() {
    if (!this._favBtn) return;
    const fav = !!this.img.favorite;
    this._favBtn.classList.toggle('is-fav', fav);
    this._favBtn.setAttribute('aria-pressed', fav ? 'true' : 'false');
    this._favBtn.title = fav ? '取消收藏' : '收藏';
    this._favBtn.setAttribute('aria-label', `${fav ? '取消收藏' : '收藏'} ${this.img.file}`);
  }

  _renderMark() {
    this._renderFavButton();
    if (!this._mark) return;
    this._mark.innerHTML = '';
    const fav = !!this.img.favorite;
    const rating = Number(this.img.rating) || 0;
    if (!fav && !rating) {
      this._mark.classList.add('hidden');
      return;
    }
    this._mark.classList.remove('hidden');
    if (fav) {
      this._mark.append(h('span', { class: 'mk-fav', text: '♥', title: '已收藏' }));
    }
    if (rating) {
      this._mark.append(h('span', { class: 'mk-rate', text: `★${rating}`, title: `评分 ${rating} 星` }));
    }
  }

  refreshMark() {
    this._renderMark();
  }

  setCompareLetter(letter) {
    const selected = !!letter;
    this.el?.classList.toggle('compare-selected', selected);
    if (!this._compareMark) return;
    if (selected) {
      this._compareMark.textContent = letter;
      this._compareMark.classList.remove('hidden');
    } else {
      this._compareMark.textContent = '';
      this._compareMark.classList.add('hidden');
    }
  }

  setSelected(selected) {
    if (!this.el) return;
    this.el.classList.toggle('selection-selected', selected);
    this.el.setAttribute('aria-pressed', selected ? 'true' : 'false');
    if (this._selectMark) this._selectMark.textContent = selected ? '✓' : '';
  }
}
