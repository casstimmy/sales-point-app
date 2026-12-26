/**
 * Printer Settings → Paper and Print Area: the roll, the side margins, and a receipt that shows
 * them as they are changed. The same on the web till and the Windows till.
 */
import { useEffect, useMemo, useState } from 'react';
import { Choice, Hint, SizeControl } from '../settings/SettingsUi';
import ReceiptSheet from './ReceiptSheet';
import { MAX_SIDE_MARGIN, PAPER_PROFILES } from '@/src/lib/printerConfig';
import { buildReceiptHtml, getReceiptSettings } from '@/src/lib/receiptHtml';
import { buildTestReceipt } from '@/src/lib/testReceipt';

const PAPERS = [
  { value: 'auto', label: 'Automatic' },
  { value: 80, label: '80 mm roll' },
  { value: 58, label: '58 mm roll' },
];
const MARGIN_LIMITS = [0, MAX_SIDE_MARGIN, 0.5];

/** Another roll starts on its own margins. */
export function paperChange(settings, paperWidth) {
  if (!PAPER_PROFILES[paperWidth] || paperWidth === settings.paperWidth) return {};
  const { sideMargin } = PAPER_PROFILES[paperWidth];
  return { paperWidth, marginLeft: sideMargin, marginRight: sideMargin };
}

/**
 * autoWidth: the roll Automatic stands for, in mm. autoHint: what Automatic does on this till.
 * designed: false when the printer writes the receipt itself, so there are no margins to set.
 */
export default function PaperSettings({ settings, onChange, autoWidth, autoHint, designed = true, staff, location }) {
  const [receiptSettings, setReceiptSettings] = useState(null);
  useEffect(() => {
    let shown = true;
    getReceiptSettings().then((found) => shown && setReceiptSettings(found));
    return () => {
      shown = false;
    };
  }, []);

  const sale = useMemo(() => buildTestReceipt(staff, location), [staff, location]);
  const sample = useMemo(() => (designed && receiptSettings ? buildReceiptHtml(sale, receiptSettings, settings) : ''), [designed, sale, receiptSettings, settings]);
  const { paperAuto, paperWidth, marginLeft, marginRight } = settings;
  const usual = PAPER_PROFILES[paperWidth].sideMargin;

  const paper = (
    <div className="space-y-2">
      <Choice
        label="Paper roll"
        options={PAPERS}
        value={paperAuto ? 'auto' : paperWidth}
        onChange={(value) => onChange({ paperAuto: value === 'auto', ...paperChange(settings, value === 'auto' ? autoWidth : value) })}
      />
      <Hint>{paperAuto ? autoHint : `Receipts are laid out for ${paperWidth} mm paper, whatever the printer says.`}</Hint>
    </div>
  );
  if (!designed) return paper;

  return (
    <div className="grid gap-6" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 17rem), 1fr))' }}>
      <div className="min-w-0 space-y-5">
        {paper}
        <SizeControl label="Left margin" unit=" mm" value={marginLeft} limits={MARGIN_LIMITS} onChange={(value) => onChange({ marginLeft: value })} />
        <SizeControl label="Right margin" unit=" mm" value={marginRight} limits={MARGIN_LIMITS} onChange={(value) => onChange({ marginRight: value })} />
        <Hint>
          The blank space kept on each side; {usual} mm suits most printers with this roll. If words are cut off on one side, raise that
          side by 1 or 2 mm and print a test receipt. The end-of-day report uses the same paper and margins.
        </Hint>
      </div>
      <div className="min-w-0">
        <div className="mb-1 text-sm font-semibold text-gray-700">How a receipt looks on {paperWidth} mm paper</div>
        <div className="rounded-lg border border-gray-200 bg-gray-100 p-2">
          {sample ? (
            <ReceiptSheet html={sample} margins={{ left: marginLeft, right: marginRight }} title="Sample receipt" />
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-gray-600">Loading the receipt design…</div>
          )}
        </div>
        <p className="mt-1 text-sm text-gray-600">The shaded sides are the margins. Its words, logo and font come from Receipt Settings in the inventory app.</p>
      </div>
    </div>
  );
}
