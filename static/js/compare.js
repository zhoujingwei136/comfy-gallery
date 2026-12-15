/* 图片对比控制器：选择模式与事件调度，展示交给 CompareView 组件 */

import { on, emit } from './state.js';
import { $ } from './dom.js';
import { CompareView } from './components/compare-view.js';

const compareBtn = $('#compareBtn');
const compareBar = $('#compareBar');
const compareBarText = $('#compareBarText');
const compareCancel = $('#compareCancel');

let choosing = false;
let picks = [];
let view = null;

function updateBar() {
  if (!choosing) {
    compareBar.classList.add('hidden');
    return;
  }
  compareBar.classList.remove('hidden');
  if (!picks.length) {
    compareBarText.textContent = '对比模式：选择第一张图片';
  } else {
    compareBarText.textContent = `已选 A：${picks[0].file} · 再选第二张`;
  }
}

function startSelection(initial = null) {
  emit('filters:close');
  choosing = true;
  picks = initial ? [initial] : [];
  document.body.classList.add('compare-mode');
  compareBtn.classList.add('active');
  compareBtn.setAttribute('aria-pressed', 'true');
  emit('compare:selection', picks.map((img) => img.name));
  updateBar();
}

function cancelSelection() {
  if (!choosing) return;
  choosing = false;
  picks = [];
  document.body.classList.remove('compare-mode');
  compareBtn.classList.remove('active');
  compareBtn.setAttribute('aria-pressed', 'false');
  compareBar.classList.add('hidden');
  emit('compare:selection', []);
}

function handlePick(img) {
  if (!choosing) return;
  const idx = picks.findIndex((p) => p.name === img.name);
  if (idx >= 0) {
    picks.splice(idx, 1);
  } else if (picks.length < 2) {
    picks.push(img);
  } else {
    picks = [picks[1], img];
  }
  emit('compare:selection', picks.map((p) => p.name));
  if (picks.length === 2) {
    openCompare(picks[0], picks[1]);
  } else {
    updateBar();
  }
}

function openCompare(a, b) {
  choosing = false;
  picks = [];
  document.body.classList.remove('compare-mode');
  compareBtn.classList.remove('active');
  compareBtn.setAttribute('aria-pressed', 'false');
  compareBar.classList.add('hidden');
  emit('compare:selection', []);
  view.open(a, b);
}

function closeCompare() {
  if (!view || !view.isOpen()) return;
  view.close();
}

export function initCompare() {
  view = new CompareView({
    onClose: () => closeCompare(),
    onOpenImage: (img) => {
      emit('viewer:open-fullscreen', img);
    },
    onReselect: () => {
      closeCompare();
      startSelection();
    },
  });
  view.mount(document.body);

  compareBtn.addEventListener('click', () => {
    if (choosing) cancelSelection();
    else startSelection();
  });
  compareCancel.addEventListener('click', cancelSelection);

  on('compare:pick', handlePick);
  on('compare:start', (img) => {
    emit('viewer:close');
    startSelection(img);
  });
  on('workspace:changed', () => {
    cancelSelection();
    closeCompare();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && choosing) {
      e.preventDefault();
      cancelSelection();
    }
  });
}
