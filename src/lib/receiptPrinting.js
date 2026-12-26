/**
 * Receipt printing. The receipt is made in receiptHtml.js; it prints through the browser's print
 * window, straight away or from a preview first (Printer Settings).
 */

import { getPrinterSettings, normalizePrinterSettings } from './printerConfig';
import { printHtmlDocument } from './printDocument';
import { buildReceiptHtml, getReceiptSettings } from './receiptHtml';

export { getReceiptSettings };

/**
 * Print a receipt using this till's printer settings.
 * @param {Object} transaction
 * @param {Object} [receiptSettings] used only when the latest settings can't be fetched or found offline
 * @param {Object} [options] { printerSettings, widthRuler } — other settings than the saved ones, and
 *   the bar across the page that ends a test receipt
 * @returns {Promise<{ success: boolean, method: string, message?: string }>}
 */
export async function printTransactionReceipt(transaction, receiptSettings = null, options = {}) {
  if (!transaction) return { success: false, method: 'none', message: 'Nothing to print' };

  try {
    const printer = normalizePrinterSettings(options.printerSettings || getPrinterSettings());
    const settings = await getReceiptSettings(receiptSettings);
    const receiptHTML = buildReceiptHtml(transaction, settings, printer, { widthRuler: options.widthRuler === true });

    if (printer.previewFirst) {
      window.dispatchEvent(
        new CustomEvent('printPreview:show', { detail: { receiptHTML, companyName: settings.companyDisplayName || '', transaction } })
      );
    } else {
      printHtmlDocument(receiptHTML);
    }
    return { success: true, method: 'browser' };
  } catch (error) {
    console.error('Error printing receipt:', error);
    return { success: false, method: 'none', message: error.message };
  }
}
