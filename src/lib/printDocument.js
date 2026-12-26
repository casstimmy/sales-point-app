/**
 * Printing a page from the browser, shared by receipts and the end-of-day report.
 */

/** Paper up to this wide is laid out as a 58 mm roll, when the printout has to fit whatever is in the printer. */
export const NARROW_PAPER = '66mm';

/**
 * Page CSS for receipt rolls. The printout fills the paper chosen in the print window, up to
 * `paperWidth` mm so it stays a receipt on an A4 page, and keeps `marginLeft` / `marginRight` mm clear
 * so nothing is cut off at either edge. On screen (the preview) it is drawn on a `paperWidth` mm strip.
 * Wrap the printout in <div class="print-page"> and finish it with <div class="print-end"></div>.
 * fitsPaper: the roll is not known, so the page adjusts itself to a narrow one.
 */
export function buildPrintPageCss({ paperWidth, marginLeft, marginRight, fitsPaper = false }) {
  return `
    @page { margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .print-page {
      max-width: ${paperWidth}mm;
      margin: 0;
      padding: 0 ${marginRight}mm 0 ${marginLeft}mm;
      color: #000;
      overflow-wrap: anywhere;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    /* Printers drop blank paper at the end; this small mark keeps the space above it */
    .print-end { width: 6mm; margin: 8mm auto 0; border-top: 0.3mm solid #000; }
    @media screen {
      .print-page { width: ${paperWidth}mm; margin: 0 auto; }
    }
    ${fitsPaper ? `@media print and (max-width: ${NARROW_PAPER}) {
      .print-page { padding: 0 ${marginRight * 0.75}mm 0 ${marginLeft * 0.75}mm; }
    }` : ''}
    img { max-width: 100%; }
  `;
}

/** Prints a complete HTML document through the browser's print window. Resolves once that has been opened. */
export function printHtmlDocument(html) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();

  return new Promise((resolve) => {
    let printed = false;
    const print = () => {
      if (printed) return;
      printed = true;
      try {
        iframe.contentWindow.addEventListener('afterprint', () => setTimeout(() => iframe.remove(), 500), { once: true });
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (error) {
        console.error('Print failed:', error);
      }
      // Some browsers never say that printing is over
      setTimeout(() => iframe.remove(), 60000);
      resolve();
    };

    // Wait for the logo and QR code, so they are not missing from the printout
    const pending = Array.from(doc.images).filter((image) => !image.complete);
    let remaining = pending.length;
    const done = () => {
      remaining -= 1;
      if (remaining <= 0) print();
    };
    pending.forEach((image) => {
      image.addEventListener('load', done, { once: true });
      image.addEventListener('error', done, { once: true });
    });
    setTimeout(print, remaining === 0 ? 50 : 2500);
  });
}
