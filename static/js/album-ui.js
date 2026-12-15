/* 相簿相关的小弹窗：名称输入与相簿选择 */

import { $, toast } from './dom.js';
import { state } from './state.js';

const nameDialog = $('#albumNameDialog');
const nameTitle = $('#albumNameTitle');
const nameInput = $('#albumNameInput');
const nameSaveBtn = $('#albumNameSaveBtn');

$('#albumNameCloseBtn')?.addEventListener('click', () => nameDialog?.close());
$('#albumNameCancelBtn')?.addEventListener('click', () => nameDialog?.close());
nameDialog?.querySelector('form')?.addEventListener('submit', (event) => {
  // 回车只用于输入法确认/保存，不应触发表单提交
  event.preventDefault();
});

export function askAlbumName({ title = '新建相簿', value = '' } = {}) {
  return new Promise((resolve) => {
    nameTitle.textContent = title;
    nameInput.value = value;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      nameSaveBtn.removeEventListener('click', onSave);
      nameInput.removeEventListener('keydown', onKey);
      nameDialog.removeEventListener('close', onClose);
      if (nameDialog.open) nameDialog.close();
      resolve(result);
    };
    const onSave = () => {
      const name = nameInput.value.trim();
      if (!name) {
        toast('请输入相簿名称');
        nameInput.focus();
        return;
      }
      finish(name);
    };
    const onKey = (event) => {
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        onSave();
      }
    };
    const onClose = () => finish(null);

    nameSaveBtn.addEventListener('click', onSave);
    nameInput.addEventListener('keydown', onKey);
    nameDialog.addEventListener('close', onClose);
    if (!nameDialog.open) nameDialog.showModal();
    requestAnimationFrame(() => {
      nameInput.focus();
      nameInput.select();
    });
  });
}

const pickerDialog = $('#albumPickerDialog');
const pickerList = $('#albumPickerList');
const pickerNewBtn = $('#albumPickerNewBtn');

export function askAlbumPicker() {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      pickerNewBtn.removeEventListener('click', onNew);
      pickerDialog.removeEventListener('close', onClose);
      if (pickerDialog.open) pickerDialog.close();
      resolve(result);
    };
    const onNew = () => finish('__new__');
    const onClose = () => finish(null);

    pickerList.innerHTML = '';
    if (!state.albums.length) {
      const empty = document.createElement('div');
      empty.className = 'album-picker-empty';
      empty.textContent = '还没有相簿，先新建一个吧';
      pickerList.appendChild(empty);
    } else {
      for (const album of state.albums) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'album-picker-item';
        const name = document.createElement('span');
        name.className = 'album-picker-name';
        name.textContent = album.name;
        const count = document.createElement('span');
        count.className = 'album-picker-count';
        count.textContent = `${album.count} 张`;
        btn.append(name, count);
        btn.addEventListener('click', () => finish(album.id));
        pickerList.appendChild(btn);
      }
    }
    pickerNewBtn.addEventListener('click', onNew);
    pickerDialog.addEventListener('close', onClose);
    if (!pickerDialog.open) pickerDialog.showModal();
  });
}
