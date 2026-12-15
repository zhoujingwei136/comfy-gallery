/* 收藏 / 评分 / 标签编辑组件；只负责界面与事件，不直接访问后端 */

import { Component, h, nextId } from './base.js';

export class AnnotationPanel extends Component {
  constructor(props = {}) {
    super(props);
    this.image = null;
    this._favBtn = null;
    this._favLabel = null;
    this._starsWrap = null;
    this._starBtns = [];
    this._ratingLabel = null;
    this._chips = null;
    this._input = null;
    this._menuId = nextId('cg-tag-menu');
    this._menu = null;
    this._suggestions = [];
    this._filtered = [];
    this._menuItems = [];
    this._menuOpen = false;
    this._activeIndex = -1;
    this._preview = 0;
    this._skipFocusOpen = false;
  }

  render() {
    this._favLabel = h('span', { text: '收藏' });
    this._favBtn = h('button', {
      type: 'button',
      class: 'org-fav',
      'aria-pressed': 'false',
      title: '收藏',
      on: { click: () => this.emit('toggle-favorite') },
    },
      h('span', { class: 'heart', 'aria-hidden': 'true', text: '♥' }),
      this._favLabel
    );

    this._starBtns = [1, 2, 3, 4, 5].map((n) => h('button', {
      type: 'button',
      dataset: { star: String(n) },
      'aria-label': `${n} 星`,
      'aria-pressed': 'false',
      title: `${n} 星`,
      text: '★',
      on: {
        click: () => this.emit('rate', n),
        mouseenter: () => this._setPreview(n),
      },
    }));

    this._starsWrap = h('div', {
      class: 'rating-stars',
      role: 'group',
      'aria-label': '评分',
      on: { mouseleave: () => this._setPreview(0) },
    }, ...this._starBtns);

    this._ratingLabel = h('span', { class: 'rating-label', text: '未评分' });
    this._chips = h('div', { class: 'tag-chips' });

    this._input = h('input', {
      type: 'text',
      placeholder: '添加标签，回车确认',
      maxLength: 32,
      autocomplete: 'off',
      role: 'combobox',
      'aria-label': '添加标签',
      'aria-autocomplete': 'list',
      'aria-expanded': 'false',
      'aria-controls': this._menuId,
      on: {
        focus: () => this._openMenu(),
        click: () => this._openMenu(),
        input: () => this._openMenu(),
        keydown: (e) => this._onInputKeydown(e),
      },
    });

    return h('div', { class: 'organize' },
      h('div', { class: 'organize-row' },
        this._favBtn,
        this._starsWrap,
        this._ratingLabel
      ),
      h('div', { class: 'tag-editor' },
        this._chips,
        h('div', { class: 'tag-add' },
          this._input,
          h('button', {
            type: 'button',
            class: 'ghost-btn',
            text: '添加',
            on: { click: () => this._submitTag() },
          })
        )
      )
    );
  }

  onMount() {
    this._menu = h('div', {
      id: this._menuId,
      class: 'dd-menu tag-suggest-menu',
      role: 'listbox',
      'aria-label': '已有标签',
    });
    document.body.append(this._menu);

    this.on(document, 'pointerdown', (e) => {
      if (!this._menuOpen) return;
      if (e.target === this._input || this._menu.contains(e.target)) return;
      this.closeMenu();
    }, true);
    this.on(document, 'scroll', (e) => {
      if (!this._menuOpen) return;
      if (e.target instanceof Node && this._menu.contains(e.target)) return;
      this._positionMenu();
    }, true);
    this.on(window, 'resize', () => {
      if (this._menuOpen) this._positionMenu();
    });
  }

  onDestroy() {
    this.closeMenu();
    this._menu?.remove();
    this._menu = null;
  }

  /* ---------------------------- 评分 ---------------------------- */

  _setPreview(n) {
    this._preview = n;
    this._starsWrap?.classList.toggle('previewing', n > 0);
    for (const btn of this._starBtns) {
      btn.classList.toggle('preview-on', Number(btn.dataset.star) <= n);
    }
    if (!this._ratingLabel) return;
    if (n > 0) {
      this._ratingLabel.textContent = `${n} 星`;
    } else if (this.image) {
      const rating = Number(this.image.rating) || 0;
      this._ratingLabel.textContent = rating ? `${rating} 星` : '未评分';
    }
  }

  /* -------------------------- 标签建议菜单 -------------------------- */

  _existingTags() {
    const tags = this.image && Array.isArray(this.image.tags) ? this.image.tags : [];
    return new Set(tags.map((t) => String(t).toLowerCase()));
  }

  _openMenu() {
    if (!this._input || !this._menu) return;
    if (this._skipFocusOpen) return;
    const existing = this._existingTags();
    const query = this._input.value.trim().toLowerCase();
    if (!this._suggestions.length) {
      this.closeMenu();
      return;
    }
    const filtered = this._suggestions.filter((tag) => {
      const key = tag.toLowerCase();
      if (existing.has(key)) return false;
      return !query || key.includes(query);
    });
    if (!filtered.length && !query) {
      this.closeMenu();
      return;
    }

    this._filtered = filtered;
    this._menu.innerHTML = '';
    this._menuItems = [];
    if (!filtered.length) {
      this._menu.append(h('div', { class: 'dd-empty', text: '没有匹配的标签' }));
    } else {
      filtered.forEach((tag, index) => {
        const item = h('button', {
          type: 'button',
          class: 'dd-item',
          role: 'option',
          'aria-selected': 'false',
          dataset: { value: tag },
          title: tag,
          on: {
            click: () => this._chooseSuggestion(tag),
            mousemove: () => this._setActive(index),
          },
        },
          h('span', { class: 'dd-txt', text: tag }),
          h('span', { class: 'tag-suggest-hint', text: '添加' })
        );
        this._menuItems.push(item);
        this._menu.append(item);
      });
    }

    this._menuOpen = true;
    this._activeIndex = -1;
    this._input.setAttribute('aria-expanded', 'true');
    this._menu.classList.add('open');
    this._positionMenu();
  }

  _positionMenu() {
    if (!this._menu || !this._input) return;
    const rect = this._input.getBoundingClientRect();
    const menu = this._menu;
    menu.style.width = 'max-content';
    menu.style.minWidth = `${Math.max(180, rect.width)}px`;
    menu.style.visibility = 'hidden';
    menu.classList.add('open');
    const width = Math.min(360, Math.max(rect.width, menu.offsetWidth));
    menu.style.width = `${width}px`;
    let left = rect.left;
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
    let top = rect.bottom + 6;
    const height = menu.offsetHeight;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - 6 - height);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = '';
  }

  _setActive(index) {
    this._activeIndex = index;
    this._menuItems.forEach((item, i) => {
      const active = i === index;
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const item = this._menuItems[index];
    if (item) item.scrollIntoView({ block: 'nearest' });
  }

  closeMenu() {
    if (!this._menu) return;
    this._menuOpen = false;
    this._activeIndex = -1;
    this._menuItems = [];
    this._filtered = [];
    this._menu.classList.remove('open');
    this._input?.setAttribute('aria-expanded', 'false');
  }

  _refocusInput() {
    if (!this._input) return;
    this._skipFocusOpen = true;
    this._input.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      this._skipFocusOpen = false;
    });
  }

  _chooseSuggestion(tag) {
    if (!this._input) return;
    this.closeMenu();
    this._input.value = '';
    const img = this.image;
    this.emit('add-tag', tag);
    if (img) this._refocusInput();
  }

  _onInputKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      if (this._menuOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.closeMenu();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      if (!this._menuOpen) {
        this._openMenu();
        e.preventDefault();
        return;
      }
      if (this._menuItems.length) {
        e.preventDefault();
        this._setActive((this._activeIndex + 1) % this._menuItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      if (this._menuOpen && this._menuItems.length) {
        e.preventDefault();
        this._setActive(this._activeIndex <= 0 ? this._menuItems.length - 1 : this._activeIndex - 1);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (this._menuOpen && this._activeIndex >= 0 && this._filtered[this._activeIndex]) {
        this._chooseSuggestion(this._filtered[this._activeIndex]);
      } else {
        this._submitTag();
      }
      return;
    }
    if (e.key === ',') {
      e.preventDefault();
      this._submitTag();
    }
  }

  _submitTag() {
    const tag = this._input?.value || '';
    this.closeMenu();
    const img = this.image;
    this.emit('add-tag', tag);
    if (this._input) this._input.value = '';
    if (img) this._refocusInput();
  }

  /* ---------------------------- 外部接口 ---------------------------- */

  setSuggestions(tags) {
    this._suggestions = Array.isArray(tags) ? tags.slice() : [];
    if (this._menuOpen) this._openMenu();
  }

  focusTagInput() {
    if (!this._input) return;
    this._skipFocusOpen = false;
    this._input.focus({ preventScroll: false });
    this._input.select();
    this._openMenu();
  }

  setImage(img, { resetInput = true } = {}) {
    this.image = img;
    if (!this.el) return;

    const fav = !!img.favorite;
    this._favBtn.classList.toggle('is-fav', fav);
    this._favBtn.setAttribute('aria-pressed', fav ? 'true' : 'false');
    this._favBtn.title = fav ? '取消收藏' : '收藏';
    this._favLabel.textContent = fav ? '已收藏' : '收藏';

    const rating = Number(img.rating) || 0;
    for (const btn of this._starBtns) {
      const n = Number(btn.dataset.star);
      const on = n <= rating;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    this._setPreview(0);

    this._chips.innerHTML = '';
    const tags = Array.isArray(img.tags) ? img.tags : [];
    if (!tags.length) {
      this._chips.append(h('span', { class: 'tag-empty', text: '暂无标签' }));
    } else {
      for (const tag of tags) {
        this._chips.append(h('span', { class: 'tag-chip' },
          h('span', { text: tag }),
          h('button', {
            type: 'button',
            title: '移除标签',
            'aria-label': `移除标签 ${tag}`,
            text: '×',
            on: { click: () => this.emit('remove-tag', tag) },
          })
        ));
      }
    }

    if (resetInput) {
      this._input.value = '';
      this.closeMenu();
    } else if (this._menuOpen) {
      this._openMenu();
    }
  }
}
