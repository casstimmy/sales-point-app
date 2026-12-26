/**
 * How this till prints, kept on this till (Printer Settings). The receipt's content and design come
 * from the inventory app's Receipt Settings.
 *
 *   paperAuto      the printout fits the roll chosen in the browser's print window
 *   paperWidth     80 | 58 (mm roll), when it is set by hand
 *   marginLeft / marginRight   mm kept clear on each side
 *   previewFirst   show the receipt on screen before it prints
 *
 * This till runs in the browser, so everything prints through the browser's print window: the server
 * is online and cannot reach a printer in the shop. The Windows till prints without a window.
 */

import { getUiSettings } from './uiSettings';

const STORAGE_KEY = 'printerSettings';
const SETTINGS_VERSION = 1;

export const MAX_SIDE_MARGIN = 12;

// These margins keep the printout inside what the print head can reach
export const PAPER_PROFILES = {
  80: { sideMargin: 4 },
  58: { sideMargin: 3 },
};

export const getDefaultPrinterSettings = () => ({
  settingsVersion: SETTINGS_VERSION,
  paperAuto: true,
  paperWidth: 80,
  marginLeft: PAPER_PROFILES[80].sideMargin,
  marginRight: PAPER_PROFILES[80].sideMargin,
  // Was one switch for the whole store in System Settings; tills follow it until they choose their own
  previewFirst: getUiSettings().system?.showPrintPreview !== false,
});

/** Fills in what is missing. Settings from before this version are dropped: none of them had any effect here. */
export function normalizePrinterSettings(raw) {
  const defaults = getDefaultPrinterSettings();
  if (raw?.settingsVersion !== SETTINGS_VERSION) return defaults;
  const paperWidth = PAPER_PROFILES[raw.paperWidth] ? Number(raw.paperWidth) : defaults.paperWidth;
  const margin = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(MAX_SIDE_MARGIN, Math.max(0, number)) : PAPER_PROFILES[paperWidth].sideMargin;
  };
  return {
    settingsVersion: SETTINGS_VERSION,
    paperAuto: raw.paperAuto !== false,
    paperWidth,
    marginLeft: margin(raw.marginLeft),
    marginRight: margin(raw.marginRight),
    previewFirst: typeof raw.previewFirst === 'boolean' ? raw.previewFirst : defaults.previewFirst,
  };
}

export function getPrinterSettings() {
  try {
    return normalizePrinterSettings(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return getDefaultPrinterSettings();
  }
}

/** Keeps the settings on this till. Returns whether that worked. */
export function setPrinterSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizePrinterSettings(settings)));
    return true;
  } catch (error) {
    console.error('Failed to save printer settings:', error);
    return false;
  }
}

/** Page measurements shared by every printout (receipts and the end-of-day report). */
export function getPrintLayout(settings = getPrinterSettings()) {
  const { paperAuto, paperWidth, marginLeft, marginRight } = normalizePrinterSettings(settings);
  return { fitsPaper: paperAuto, paperWidth, marginLeft, marginRight, contentWidth: paperWidth - marginLeft - marginRight };
}

/** For the side menu: { available, dialog, message } about where receipts go. */
export const getReceiptPrinterHealth = async () => ({
  available: false,
  dialog: true,
  message: 'Receipts print through the print window.',
});
