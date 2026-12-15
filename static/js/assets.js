/* 图片的跨视图唯一标识 */

const SEPARATOR = '::';
const LEGACY_SEPARATOR = '\u0000';

export function makeAssetKey(wsId, name) {
  return `${wsId || ''}${SEPARATOR}${name || ''}`;
}

export function assetKey(img) {
  return makeAssetKey(img?.wsId, img?.name);
}

/** 兼容旧版本写入地址栏的 `%00` 分隔图片标识。 */
export function normalizeAssetRef(raw) {
  const text = String(raw || '');
  const legacy = text.indexOf(LEGACY_SEPARATOR);
  if (legacy < 0) return text;
  return makeAssetKey(text.slice(0, legacy), text.slice(legacy + 1));
}
