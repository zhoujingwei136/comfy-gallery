/* 自定义下拉框：替代 macOS 原生 select 菜单 */

const ddState = { open: null };

function closeDropdown() {
  const open = ddState.open;
  if (!open) return;
  open.dd.classList.remove('open');
  open.trigger.setAttribute('aria-expanded', 'false');
  open.menu.classList.remove('open');
  ddState.open = null;
}

function syncDropdownLabel(ref) {
  const opt = ref.select.selectedOptions[0];
  ref.label.textContent = opt ? opt.textContent : '—';
  ref.trigger.title = opt ? (opt.title || opt.textContent) : '';
  for (const item of ref.items) {
    const selected = item.dataset.value === ref.select.value;
    item.classList.toggle('selected', selected);
    item.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
}

function buildDropdown(ref) {
  const { select, menu } = ref;
  menu.innerHTML = '';
  ref.items = [];
  Array.from(select.options).forEach((opt, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'dd-item';
    item.setAttribute('role', 'option');
    item.dataset.value = opt.value;
    item.title = opt.title || opt.textContent;
    const check = document.createElement('span');
    check.className = 'dd-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';
    const text = document.createElement('span');
    text.className = 'dd-txt';
    text.textContent = opt.textContent;
    item.append(check, text);
    item.addEventListener('click', () => chooseDropdown(ref, opt.value));
    item.addEventListener('mousemove', () => setDropdownActive(ref, index));
    menu.appendChild(item);
    ref.items.push(item);
  });
  syncDropdownLabel(ref);
}

function setDropdownActive(ref, index) {
  ref.active = index;
  ref.items.forEach((item, i) => item.classList.toggle('active', i === index));
  const item = ref.items[index];
  if (item) item.scrollIntoView({ block: 'nearest' });
}

function positionDropdown(ref) {
  const tr = ref.trigger.getBoundingClientRect();
  const { menu } = ref;
  menu.style.width = 'max-content';
  menu.style.visibility = 'hidden';
  menu.classList.add('open');
  const width = Math.min(380, Math.max(tr.width, menu.offsetWidth));
  menu.style.width = `${width}px`;
  let left = tr.left;
  if (left + width > window.innerWidth - 8) left = Math.max(8, tr.right - width);
  let top = tr.bottom + 6;
  const height = menu.offsetHeight;
  if (top + height > window.innerHeight - 8) top = Math.max(8, tr.top - 6 - height);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = '';
}

function openDropdown(ref) {
  if (ddState.open === ref) { closeDropdown(); return; }
  closeDropdown();
  buildDropdown(ref);
  positionDropdown(ref);
  ref.dd.classList.add('open');
  ref.trigger.setAttribute('aria-expanded', 'true');
  ref.openScrollY = window.scrollY;
  ddState.open = ref;
  const selectedIndex = Math.max(0, Array.from(ref.select.options).findIndex((o) => o.value === ref.select.value));
  setDropdownActive(ref, selectedIndex);
  ref.menu.focus({ preventScroll: true });
}

function chooseDropdown(ref, value) {
  ref.select.value = value;
  syncDropdownLabel(ref);
  closeDropdown();
  ref.trigger.focus({ preventScroll: true });
  ref.select.dispatchEvent(new Event('change', { bubbles: true }));
}

export function refreshDropdown(select) {
  const ref = select._dd;
  if (!ref) return;
  if (ddState.open === ref) closeDropdown();
  buildDropdown(ref);
}

function enhanceSelect(select) {
  if (select._dd) { refreshDropdown(select); return; }
  select.classList.add('native-hidden');

  const dd = document.createElement('div');
  dd.className = 'dd';
  if (select.id === 'sortBy') dd.classList.add('dd-sort');
  if (select.classList.contains('filter')) dd.classList.add('dd-filter');
  if (select.id === 'workspaceSelect') dd.classList.add('dd-ws');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'dd-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const label = document.createElement('span');
  label.className = 'dd-label';
  const chev = document.createElement('span');
  chev.className = 'dd-chev';
  chev.innerHTML = '<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  trigger.append(label, chev);
  if (select.id === 'workspaceSelect') {
    const icon = document.createElement('span');
    icon.className = 'dd-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    trigger.prepend(icon);
  }
  dd.appendChild(trigger);

  const menu = document.createElement('div');
  menu.className = 'dd-menu';
  menu.setAttribute('role', 'listbox');
  menu.tabIndex = -1;
  document.body.appendChild(menu);

  select.after(dd);

  const ref = { select, dd, trigger, label, menu, items: [], active: -1 };
  select._dd = ref;

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    openDropdown(ref);
  });
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openDropdown(ref);
    }
  });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setDropdownActive(ref, Math.min(ref.items.length - 1, ref.active + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setDropdownActive(ref, Math.max(0, ref.active - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setDropdownActive(ref, 0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setDropdownActive(ref, ref.items.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const item = ref.items[ref.active];
      if (item) chooseDropdown(ref, item.dataset.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown();
      ref.trigger.focus({ preventScroll: true });
    } else if (e.key === 'Tab') {
      closeDropdown();
    }
  });

  buildDropdown(ref);
}

document.addEventListener('pointerdown', (e) => {
  const open = ddState.open;
  if (!open) return;
  if (open.dd.contains(e.target) || open.menu.contains(e.target)) return;
  closeDropdown();
}, true);

window.addEventListener('scroll', (e) => {
  const open = ddState.open;
  if (!open) return;
  if (open.menu.contains(e.target)) return;
  // 同一滚动位置的事件（例如截图工具触发的无位移滚动）不关闭菜单
  if (window.scrollY === open.openScrollY) return;
  closeDropdown();
}, true);

window.addEventListener('resize', () => {
  if (ddState.open) positionDropdown(ddState.open);
});

export function enhanceAllSelects() {
  document.querySelectorAll('.topbar select').forEach(enhanceSelect);
}
