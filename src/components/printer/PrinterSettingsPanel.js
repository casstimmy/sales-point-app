/**
 * Printer Settings: this till's paper, margins and preview. The web till prints through the browser's
 * print window, so there is no printer to connect here (see lib/printerConfig.js).
 */
import { useState } from 'react';
import { faDesktop, faEye, faScroll } from '@fortawesome/free-solid-svg-icons';
import { Notice, SaveBar, Section, SettingsPage, Tick, plainButton } from '../settings/SettingsUi';
import PaperSettings from './PaperSettings';
import { showConfirm } from '../common/ConfirmDialog';
import { showToast } from '../common/Toast';
import { keptChanges, useKeptChanges } from '@/src/hooks/useKeptChanges';
import { getDefaultPrinterSettings, getPrinterSettings, setPrinterSettings } from '@/src/lib/printerConfig';
import { printTransactionReceipt } from '@/src/lib/receiptPrinting';
import { buildTestReceipt } from '@/src/lib/testReceipt';

const PAGE = 'Printer Settings';

const PRINT_WINDOW_STEPS = [
  ['Press Print test receipt', 'at the bottom of this page. The print window opens.'],
  ['Destination:', 'choose the receipt printer. The browser remembers it for next time.'],
  ['Paper size', '(under More settings): choose the roll in the printer, 80 mm or 58 mm. Leave Margins and Scale on Default.'],
  ['Print.', 'The bar at the end of the receipt should be whole, with the same small gap on both sides.'],
];

export default function PrinterSettingsPanel({ staff = null, location = null }) {
  const [settings, setSettings] = useState(() => keptChanges(PAGE, staff?._id) || getPrinterSettings());
  const [saved, setSaved] = useState(getPrinterSettings);
  const [open, setOpen] = useState({ paper: true, before: true });
  const [status, setStatus] = useState({ text: '', bad: false });
  const [printing, setPrinting] = useState(false);
  const isChanged = JSON.stringify(settings) !== JSON.stringify(saved);
  useKeptChanges(PAGE, staff?._id, isChanged ? settings : null);

  const update = (changes) => setSettings((now) => ({ ...now, ...changes }));
  const section = (key) => ({ open: open[key], onToggle: () => setOpen((now) => ({ ...now, [key]: !now[key] })) });

  const save = (next) => {
    if (!setPrinterSettings(next)) return setStatus({ text: 'Not saved: this browser has no room left.', bad: true });
    setSettings(next);
    setSaved(next);
    setStatus({ text: 'Saved on this till', bad: false });
  };

  const handleReset = async () => {
    const ok = await showConfirm('The paper, margins and preview of this till go back to how they were at first.', {
      title: 'Reset Printer Settings',
      confirmLabel: 'Reset',
      variant: 'danger',
    });
    if (ok) save(getDefaultPrinterSettings());
  };

  const handleTestPrint = async () => {
    setPrinting(true);
    const result = await printTransactionReceipt(buildTestReceipt(staff, location), null, { printerSettings: settings, widthRuler: true });
    if (!result.success) showToast(`Test receipt not printed: ${result.message}`, 'error');
    setPrinting(false);
  };

  return (
    <SettingsPage
      title={PAGE}
      intro="How receipts print from this till. Each till keeps its own settings."
      saveBar={
        <SaveBar isChanged={isChanged} status={status} onSave={() => save(settings)} onReset={handleReset}>
          <button type="button" onClick={handleTestPrint} disabled={printing} className={`rounded px-3 py-2.5 transition disabled:opacity-50 xl:px-5 ${plainButton}`}>
            Print test receipt
          </button>
        </SaveBar>
      }
    >
      <Section icon={faScroll} iconClass="text-indigo-600" title="Paper and Print Area" {...section('paper')}>
        <PaperSettings
          settings={settings}
          onChange={update}
          autoWidth={80}
          autoHint="Receipts fit the paper size chosen in the print window, 80 mm or 58 mm."
          staff={staff}
          location={location}
        />
      </Section>

      <Section icon={faEye} iconClass="text-emerald-600" title="Before Printing" {...section('before')}>
        <Tick
          label="Show the receipt on screen first"
          hint={
            settings.previewFirst
              ? 'Staff see the receipt and press Print Receipt. The print window opens after that.'
              : 'The print window opens as soon as a sale is done.'
          }
          checked={settings.previewFirst}
          onChange={(previewFirst) => update({ previewFirst })}
        />
      </Section>

      <Section icon={faDesktop} iconClass="text-blue-600" title="Choosing the Printer" {...section('printer')}>
        <p className="text-sm text-gray-700">The printer is chosen in the browser&apos;s print window, once on each till:</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700">
          {PRINT_WINDOW_STEPS.map(([what, how]) => (
            <li key={what}>
              <strong>{what}</strong> {how}
            </li>
          ))}
        </ol>
        <Notice text="A browser always shows its print window. The St Michael's POS app for Windows prints straight to the till's printer without it." />
      </Section>
    </SettingsPage>
  );
}
