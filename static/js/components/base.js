/* 轻量组件基类与 DOM 构造工具（无框架、无构建） */

let uid = 0;

export function nextId(prefix = 'cg') {
  uid += 1;
  return `${prefix}-${uid}`;
}

const ATTR_KEYS = new Set(['role', 'for', 'list', 'tabindex']);

function appendChild(parent, child) {
  if (child === null || child === undefined || child === false || child === true) return;
  if (Array.isArray(child)) {
    for (const item of child) appendChild(parent, item);
    return;
  }
  parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
}

/**
 * 创建元素：h('button', { class: 'x', on: { click: fn } }, '文本', childNode)
 * 文本子节点始终按文本插入，避免把文件名等数据当作 HTML。
 */
export function h(tag, attrs, ...children) {
  if (attrs instanceof Node || Array.isArray(attrs) || typeof attrs !== 'object' || attrs === null) {
    if (attrs !== null && attrs !== undefined) children.unshift(attrs);
    attrs = null;
  }
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style') Object.assign(el.style, value);
      else if (key === 'on') {
        for (const [type, handler] of Object.entries(value)) {
          if (typeof handler === 'function') el.addEventListener(type, handler);
        }
      } else if (key.startsWith('aria-') || key.startsWith('data-') || ATTR_KEYS.has(key)) {
        el.setAttribute(key, value === true ? '' : String(value));
      } else if (key in el && key !== 'list') {
        el[key] = value;
      } else {
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  appendChild(el, children);
  return el;
}

export class Component {
  constructor(props = {}) {
    this.props = props;
    this.el = null;
    this._listeners = [];
    this._mounted = false;
  }

  render() {
    return document.createElement('div');
  }

  mount(target) {
    if (!this.el) this.el = this.render();
    if (target) target.append(this.el);
    if (!this._mounted) {
      this._mounted = true;
      this.onMount?.();
    }
    return this;
  }

  on(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this._listeners.push({ target, type, handler, options });
    return this;
  }

  emit(type, detail) {
    this.el?.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }

  $(selector) {
    return this.el?.querySelector(selector) || null;
  }

  $$(selector) {
    return this.el ? [...this.el.querySelectorAll(selector)] : [];
  }

  destroy() {
    this.onDestroy?.();
    for (const { target, type, handler, options } of this._listeners) {
      target.removeEventListener(type, handler, options);
    }
    this._listeners = [];
    this.el?.remove();
    this.el = null;
    this._mounted = false;
  }
}
