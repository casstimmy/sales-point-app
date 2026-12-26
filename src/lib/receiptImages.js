/**
 * Receipt pictures (store logo, QR code) kept on the till.
 *
 * They live on the internet, so without this every receipt waited for them to download, and came
 * out without them when the shop's internet was down. The copy kept here is used straight away; a
 * newer one is fetched in the background for the next receipt.
 */

const KEY_PREFIX = 'receiptImage:';
const MAX_LENGTH = 700 * 1024;
const refreshed = new Set(); // once per page load is enough

const read = (kind) => {
  try {
    return JSON.parse(localStorage.getItem(`${KEY_PREFIX}${kind}`) || 'null');
  } catch {
    return null;
  }
};

const save = (kind, src, dataUrl) => {
  if (!dataUrl?.startsWith('data:image/') || dataUrl.length > MAX_LENGTH) return;
  try {
    localStorage.setItem(`${KEY_PREFIX}${kind}`, JSON.stringify({ src, dataUrl }));
  } catch {
    // Storage is full: the receipt loads the picture from its address instead
  }
};

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const loaders = {
  // The logo is in cloud storage, which a page can't read directly; the POS server hands it over
  logo: async () => (await (await fetch('/api/store/logo-data', { signal: AbortSignal.timeout(10000) })).json())?.dataUrl || '',
  qr: async (src) => blobToDataUrl(await (await fetch(src, { signal: AbortSignal.timeout(10000) })).blob()),
};

/**
 * The picture kept for this address, or the address itself while there is none.
 * kind: 'logo' | 'qr'
 */
export function keptReceiptImage(kind, src) {
  if (typeof window === 'undefined' || !/^https?:/i.test(String(src || ''))) return src;
  const kept = read(kind);
  if (!refreshed.has(`${kind}:${src}`)) {
    refreshed.add(`${kind}:${src}`);
    loaders[kind](src).then((dataUrl) => save(kind, src, dataUrl)).catch(() => refreshed.delete(`${kind}:${src}`));
  }
  return kept?.src === src ? kept.dataUrl : src;
}
