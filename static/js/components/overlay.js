/* 全屏浮层组件基类：负责显示/隐藏、锁定页面滚动和 Esc 关闭 */

import { Component } from './base.js';

export class Overlay extends Component {
  constructor(props = {}) {
    super(props);
    this.bodyClass = props.bodyClass || 'overlay-open';
    this._onEscape = props.onEscape || null;
  }

  onMount() {
    this.on(document, 'keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !this.isOpen()) return;
      e.preventDefault();
      if (this._onEscape) this._onEscape();
      else this.close();
    });
  }

  isOpen() {
    return !!this.el && !this.el.classList.contains('hidden');
  }

  open() {
    if (!this.el) return;
    this.el.classList.remove('hidden');
    document.body.classList.add(this.bodyClass);
    this.onOpen?.();
  }

  close() {
    if (!this.el) return;
    this.el.classList.add('hidden');
    document.body.classList.remove(this.bodyClass);
    this.onClose?.();
  }

  destroy() {
    document.body.classList.remove(this.bodyClass);
    super.destroy();
  }
}
