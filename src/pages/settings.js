/**
 * Settings Page
 *
 * Sizes and gaps of MENU and the cart, sidebar, till controls, payment and the login page (printing: Printer Settings).
 * The screen around the page shows the choices as they are made; Save keeps them, for every till.
 */

'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faPrint,
  faBoxes,
  faGripHorizontal,
  faClock,
  faCoins,
  faRulerCombined,
  faSlidersH,
  faShoppingCart,
  faMapMarkerAlt,
  faSignOutAlt,
  faUserClock,
  faTableCellsLarge,
} from '@fortawesome/free-solid-svg-icons';
import {
  getUiSettings,
  saveUiSettings,
  defaultUiSettings,
  DIRECTOR_MEMO_ACCOUNT_OPTIONS,
} from '@/src/lib/uiSettings';
import { useStaff } from '@/src/context/StaffContext';
import SizeSettings from '@/src/components/pos/SizeSettings';
import { SaveBar, Section, SettingsPage, SizeControl, Tick } from '@/src/components/settings/SettingsUi';
import { keptChanges, useKeptChanges } from '@/src/hooks/useKeptChanges';
import { hasPosPermission } from '@/src/lib/posPermissions';
import { showConfirm } from '@/src/components/common/ConfirmDialog';

const WIDTH_OPTIONS = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'wide', label: 'Wide' },
];

const PAYMENT_SCALE_OPTIONS = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
];

const PAGE = 'System Settings';

export default function SystemSettings() {
  const router = useRouter();
  const { staff } = useStaff();
  const [settings, setSettings] = useState(() => keptChanges(PAGE, staff?._id) || getUiSettings());
  const [saved, setSaved] = useState(getUiSettings);
  const [allLocations, setAllLocations] = useState([]);
  const [expanded, setExpanded] = useState({ sizes: true });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState({ text: '', bad: false });
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const isChanged = JSON.stringify(settings) !== JSON.stringify(saved);

  // Track online/offline status
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // The cart, the sidebar and the rest follow the choices as they are made. The scales wait for Save:
  // they would move the slider from under the finger.
  useEffect(() => {
    const { contentScale, textScale } = getUiSettings().system;
    window.dispatchEvent(new CustomEvent('uiSettings:updated', { detail: { ...settings, system: { ...settings.system, contentScale, textScale } } }));
  }, [settings]);

  const latest = useKeptChanges(PAGE, staff?._id, isChanged && !saving ? settings : null);
  // On leaving, back to what is saved
  useEffect(() => () => window.dispatchEvent(new CustomEvent('uiSettings:updated')), []);

  useEffect(() => {
    const fetchServerSettings = async () => {
      if (!staff?.storeId || !isOnline) return;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(`/api/ui-settings?storeId=${staff.storeId}`, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.settings) {
          const fromStore = saveUiSettings(data.settings);
          setSaved(fromStore);
          if (!latest.current) setSettings(fromStore);
        }
      } catch (err) {
        // fallback to local settings
      }
    };

    fetchServerSettings();
  }, [staff?.storeId, isOnline, latest]);

  // Fetch all locations for the location selector
  useEffect(() => {
    const fetchLocations = async () => {
      try {
        // Try cached first
        const cached = localStorage.getItem('cachedLocations');
        if (cached) {
          setAllLocations(JSON.parse(cached));
        }
        // Then try API only if online
        if (!isOnline) return;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        const res = await fetch('/api/store/init-locations', { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          if (data.store?.locations) {
            const active = data.store.locations.filter(loc => loc.isActive !== false);
            setAllLocations(active);
          }
        }
      } catch (err) {
        console.warn('Could not fetch locations for settings:', err);
      }
    };
    fetchLocations();
  }, [isOnline]);

  const toggleSection = (key) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const updateSidebarSection = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      sidebarSections: {
        ...prev.sidebarSections,
        [key]: value,
      },
    }));
  };

  const updateAdminControl = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      adminControls: {
        ...prev.adminControls,
        [key]: value,
      },
    }));
  };

  const updateCartPanelButton = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      cartPanelButtons: {
        ...(prev.cartPanelButtons || {}),
        [key]: value,
      },
    }));
  };

  /** Puts changes into one part of the settings. */
  const updateGroup = (group, changes) => {
    setSettings((prev) => ({ ...prev, [group]: { ...prev[group], ...changes } }));
  };

  const updatePaymentSetting = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      payment: {
        ...prev.payment,
        [key]: value,
      },
    }));
  };

  const updateSystemSetting = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      system: {
        ...prev.system,
        [key]: value,
      },
    }));
  };

  const updateLoginSetting = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      login: {
        ...prev.login,
        [key]: value,
      },
    }));
  };

  const toggleLocationVisibility = (locationId) => {
    setSettings((prev) => {
      const current = prev.login?.visibleLocationIds || [];
      const next = current.includes(locationId)
        ? current.filter((id) => id !== locationId)
        : [...current, locationId];
      return {
        ...prev,
        login: {
          ...prev.login,
          visibleLocationIds: next,
        },
      };
    });
  };

  const updateQuickAmount = (key, value) => {
    setSettings((prev) => ({
      ...prev,
      payment: {
        ...prev.payment,
        quickAmounts: {
          ...(prev.payment?.quickAmounts || {}),
          [key]: value,
        },
      },
    }));
  };

  const save = async (next) => {
    setSaving(true);
    setStatus({ text: '', bad: false });
    try {
      // This till first, so it works offline too
      let kept = saveUiSettings(next);
      let everywhere = false;
      if (staff?.storeId) {
        try {
          const res = await fetch('/api/ui-settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ storeId: staff.storeId, settings: kept }),
            signal: AbortSignal.timeout(8000),
          });
          const data = res.ok ? await res.json() : null;
          if (data?.settings) {
            kept = saveUiSettings(data.settings);
            everywhere = true;
          }
        } catch (syncErr) {
          console.warn('Settings saved on this till only:', syncErr.message);
        }
      }
      setSettings(kept);
      setSaved(kept);
      setStatus(everywhere ? { text: 'Saved', bad: false } : { text: 'Saved on this till only. Save again when the internet is back, so it stays.', bad: true });
    } catch (err) {
      setStatus({ text: `Not saved: ${err.message}`, bad: true });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    const ok = await showConfirm('Every setting on this page goes back to how it was at first, on every till.', {
      title: 'Reset Settings',
      confirmLabel: 'Reset',
      variant: 'danger',
    });
    if (ok) await save(defaultUiSettings);
  };

  const summary = {
    sidebar: [
      settings.sidebarSections?.print ? 'Print' : null,
      settings.sidebarSections?.stock ? 'Stock' : null,
      settings.sidebarSections?.apps ? 'Apps' : null,
    ].filter(Boolean),
    till: [
      settings.adminControls?.openTillCashEntry ? 'Open Till cash entry enabled' : 'Open Till cash entry disabled',
      settings.adminControls?.adjustFloat ? 'Adjust Float enabled' : 'Adjust Float disabled',
    ],
    sizes: [
      ...[
        ['Product cards', settings.productCards],
        ['Category cards', settings.categoryCards],
      ].map(([name, cards]) => `${name}: size ${cards.size}%, text ${cards.text}%, gap ${cards.gap}px, ${cards.perRow || 'auto'} in a row`),
      `Cart: ${settings.layout.cartPanelWidth}, lines ${settings.cartLines.size}%, text ${settings.cartLines.text}%, gap ${settings.cartLines.gap}px, buttons ${settings.cartLines.buttons}%`,
      `Sidebar width: ${settings.layout.sidebarWidth}`,
    ],
    payment: [
      `Payment scale: ${settings.payment?.scale || defaultUiSettings.payment.scale}`,
      `Payment content size: ${settings.payment?.contentSize || defaultUiSettings.payment.contentSize}`,
      `Keypad size: ${settings.payment?.keypadSize || defaultUiSettings.payment.keypadSize}`,
      `Quick amounts: ${Object.entries(settings.payment?.quickAmounts || defaultUiSettings.payment.quickAmounts)
        .filter(([, enabled]) => enabled)
        .map(([label]) => (label === 'exact' ? 'Exact' : `₦${label}`))
        .join(', ') || 'None'}`,
    ],
    system: [
      `Content scale: ${settings.system.contentScale}%`,
      `Text size: ${settings.system.textScale}%`,
    ],
    login: [
      `Exit button: ${settings.login?.showExitButton !== false ? 'Shown' : 'Hidden'}`,
      `Clock In/Out: ${settings.login?.showClockInOut !== false ? 'Shown' : 'Hidden'}`,
      `Visible locations: ${(settings.login?.visibleLocationIds || []).length > 0 ? (settings.login.visibleLocationIds.length + ' selected') : 'All'}`,
    ],
  };

  // Settings page is accessible to all staff roles - settings are store-wide

  return (
    <SettingsPage
      title="System Settings"
      intro="Changes show on the screen at once. Save keeps them, on every till."
      badge={!isOnline && <span className="rounded-full bg-amber-500 px-3 py-1 text-xs font-bold text-white">OFFLINE — Saved locally</span>}
      saveBar={<SaveBar isChanged={isChanged} saving={saving} status={status} onSave={() => save(settings)} onReset={handleReset} />}
    >
      {/* MENU and cart sizes */}
      <Section icon={faTableCellsLarge} iconClass="text-indigo-600" title="Cards and Cart: Sizes and Gaps" open={expanded.sizes} onToggle={() => toggleSection('sizes')}>
        <SizeSettings settings={settings} onChange={updateGroup} />
      </Section>

      {/* Sidebar Sections */}
      <Section icon={faSlidersH} iconClass="text-blue-600" title="Sidebar Sections" open={expanded.sidebar} onToggle={() => toggleSection('sidebar')}>
        <p className="text-sm text-gray-600">
          Show or hide sidebar sections like Print, Stock, and Apps.
        </p>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.sidebarSections?.print !== false}
            onChange={(e) => updateSidebarSection('print', e.target.checked)}
          />
          <FontAwesomeIcon icon={faPrint} className="text-purple-600 w-4 h-4" />
          <span className="font-semibold text-gray-700">Print</span>
        </label>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.sidebarSections?.stock !== false}
            onChange={(e) => updateSidebarSection('stock', e.target.checked)}
          />
          <FontAwesomeIcon icon={faBoxes} className="text-orange-600 w-4 h-4" />
          <span className="font-semibold text-gray-700">Stock</span>
        </label>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.sidebarSections?.apps !== false}
            onChange={(e) => updateSidebarSection('apps', e.target.checked)}
          />
          <FontAwesomeIcon icon={faGripHorizontal} className="text-green-600 w-4 h-4" />
          <span className="font-semibold text-gray-700">Apps</span>
        </label>

        <div>
          <label htmlFor="sidebar-width" className="block text-sm font-semibold text-gray-700 mb-2">
            Sidebar Width
          </label>
          <select
            id="sidebar-width"
            value={settings.layout.sidebarWidth}
            onChange={(e) => updateGroup('layout', { sidebarWidth: e.target.value })}
            className="w-full border border-gray-300 rounded p-2 focus:ring-2 focus:ring-blue-500"
          >
            {WIDTH_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </Section>

      {/* Till Controls */}
      <Section icon={faCoins} iconClass="text-amber-600" title="Till Cash & Float" open={expanded.till} onToggle={() => toggleSection('till')}>
        <p className="text-sm text-gray-600">
          Control the Open Till cash entry and Adjust Float access.
        </p>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.adminControls?.openTillCashEntry !== false}
            onChange={(e) => updateAdminControl('openTillCashEntry', e.target.checked)}
          />
          <FontAwesomeIcon icon={faClock} className="text-blue-600 w-4 h-4" />
          <span className="font-semibold text-gray-700">Open Till Cash Entry</span>
        </label>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.adminControls?.adjustFloat !== false}
            onChange={(e) => updateAdminControl('adjustFloat', e.target.checked)}
          />
          <FontAwesomeIcon icon={faCoins} className="text-emerald-600 w-4 h-4" />
          <span className="font-semibold text-gray-700">Adjust Float (Add/Remove Cash)</span>
        </label>
      </Section>

      {/* Cart Panel Buttons */}
      <Section icon={faShoppingCart} iconClass="text-cyan-600" title="Cart Panel Buttons" open={expanded.cartButtons} onToggle={() => toggleSection('cartButtons')}>
        <p className="text-sm text-gray-600">
          Control which action buttons are visible in the cart panel. Hidden buttons&apos; space is redistributed to visible ones.
        </p>
        {[
          { key: 'print', label: 'Print', desc: 'Print current order receipt' },
          { key: 'adjust', label: 'Adjust Float', desc: 'Add/remove cash from till' },
          { key: 'delete', label: 'Delete', desc: 'Clear the current cart' },
          { key: 'hold', label: 'Hold', desc: 'Hold current order for later' },
          { key: 'pay', label: 'Pay', desc: 'Proceed to payment' },
        ].map((btn) => (
          <label key={btn.key} className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={settings.cartPanelButtons?.[btn.key] !== false}
              onChange={(e) => updateCartPanelButton(btn.key, e.target.checked)}
            />
            <div>
              <span className="font-semibold text-gray-700">{btn.label}</span>
              <span className="text-xs text-gray-500 ml-2">{btn.desc}</span>
            </div>
          </label>
        ))}
      </Section>

      {/* Complete Payment Styling */}
      <Section icon={faRulerCombined} iconClass="text-emerald-600" title="Complete Payment Styling" open={expanded.payment} onToggle={() => toggleSection('payment')}>
        <p className="text-sm text-gray-600">
          Control the payment screen scale, text size, and quick amount buttons.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Payment Scale
            </label>
            <select
              value={settings.payment?.scale || 'standard'}
              onChange={(e) => updatePaymentSetting('scale', e.target.value)}
              className="w-full border border-gray-300 rounded p-2 focus:ring-2 focus:ring-blue-500"
            >
              {PAYMENT_SCALE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Payment Content Size
            </label>
            <select
              value={settings.payment?.contentSize || 'standard'}
              onChange={(e) => updatePaymentSetting('contentSize', e.target.value)}
              className="w-full border border-gray-300 rounded p-2 focus:ring-2 focus:ring-blue-500"
            >
              {PAYMENT_SCALE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Keypad Size
            </label>
            <select
              value={settings.payment?.keypadSize || 'standard'}
              onChange={(e) => updatePaymentSetting('keypadSize', e.target.value)}
              className="w-full border border-gray-300 rounded p-2 focus:ring-2 focus:ring-blue-500"
            >
              {PAYMENT_SCALE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            Quick Amount Buttons
          </label>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[500, 1000, 2000, 5000, 10000, 20000, 50000].map((amount) => (
              <label key={amount} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.payment?.quickAmounts?.[amount] !== false}
                  onChange={(e) => updateQuickAmount(amount, e.target.checked)}
                />
                <span className="text-sm font-semibold text-gray-700">₦{amount >= 1000 ? `${amount / 1000}K` : amount}</span>
              </label>
            ))}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.payment?.quickAmounts?.exact !== false}
                onChange={(e) => updateQuickAmount('exact', e.target.checked)}
              />
              <span className="text-sm font-semibold text-gray-700">Exact</span>
            </label>
          </div>
        </div>
      </Section>

      {/* Whole screen */}
      <Section icon={faRulerCombined} iconClass="text-cyan-600" title="Whole Screen: Scale and Text Size" open={expanded.system} onToggle={() => toggleSection('system')}>
        <p className="text-sm text-gray-600">
          For screens where everything is too small or too big. These two change when you save.
        </p>
        <SizeControl label="Buttons, pictures and spacing" value={settings.system.contentScale} limits={[60, 150, 5]} onChange={(value) => updateSystemSetting('contentScale', value)} />
        <SizeControl label="Text size" value={settings.system.textScale} limits={[80, 150, 5]} onChange={(value) => updateSystemSetting('textScale', value)} />
      </Section>

      {/* Products and printing */}
      <Section icon={faPrint} iconClass="text-blue-600" title="Products and Printing" open={expanded.systemPrint} onToggle={() => toggleSection('systemPrint')}>
        <Tick
          label="Refresh product quantities after each sale"
          hint="With good internet, quantities update by themselves after a sale. Offline, they update when the connection is back."
          checked={settings.system?.autoRefreshProducts !== false}
          onChange={(checked) => updateSystemSetting('autoRefreshProducts', checked)}
        />
        {hasPosPermission(staff, 'printerSettingsAccess') && (
          <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
            <button type="button" onClick={() => router.push('/printer-settings')} className="flex items-center gap-2 rounded bg-blue-600 px-4 py-2 text-white transition hover:bg-blue-700">
              <FontAwesomeIcon icon={faPrint} className="h-4 w-4" />
              Open Printer Settings
            </button>
            <span className="min-w-0 flex-1 basis-56 text-sm text-gray-600">Paper, preview and test print. Each till keeps its own.</span>
          </div>
        )}
      </Section>

      {/* Login Page Settings */}
      <Section icon={faMapMarkerAlt} iconClass="text-teal-600" title="Login Page Settings" open={expanded.login} onToggle={() => toggleSection('login')}>
        {/* Visible Locations */}
        <div>
          <p className="text-sm font-semibold text-gray-900 mb-1">Visible Locations on Login</p>
          <p className="text-sm text-gray-600 mb-3">
            Select which locations appear on the login page. If none are selected, all locations are shown.
          </p>
          {allLocations.length === 0 ? (
            <p className="text-sm text-gray-500 italic">No locations found. Connect to the server to load locations.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {allLocations.map((loc) => {
                const isSelected = (settings.login?.visibleLocationIds || []).includes(loc._id);
                return (
                  <label
                    key={loc._id}
                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition ${
                      isSelected
                        ? 'border-teal-400 bg-teal-50'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleLocationVisibility(loc._id)}
                      className="accent-teal-600"
                    />
                    <div>
                      <span className="font-semibold text-gray-800">{loc.name}</span>
                      {loc.address && (
                        <span className="block text-xs text-gray-500">{loc.address}</span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
          {(settings.login?.visibleLocationIds || []).length > 0 && (
            <button
              type="button"
              onClick={() => updateLoginSetting('visibleLocationIds', [])}
              className="mt-2 text-sm text-teal-600 hover:text-teal-700 underline"
            >
              Clear selection (show all)
            </button>
          )}
        </div>

        {/* Exit Button Toggle */}
        <div className="border-t border-gray-100 pt-4">
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={settings.login?.showExitButton !== false}
              onChange={(e) => updateLoginSetting('showExitButton', e.target.checked)}
            />
            <FontAwesomeIcon icon={faSignOutAlt} className="text-red-500 w-4 h-4" />
            <div>
              <span className="font-semibold text-gray-700">Show Exit Button</span>
              <span className="block text-xs text-gray-500">Show or hide the EXIT button on the login page</span>
            </div>
          </label>
        </div>

        {/* Clock In/Out Toggle */}
        <div className="border-t border-gray-100 pt-4">
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={settings.login?.showClockInOut !== false}
              onChange={(e) => updateLoginSetting('showClockInOut', e.target.checked)}
            />
            <FontAwesomeIcon icon={faUserClock} className="text-blue-500 w-4 h-4" />
            <div>
              <span className="font-semibold text-gray-700">Show Clock In/Out Button</span>
              <span className="block text-xs text-gray-500">Show or hide the Clock In/Out button on the login page</span>
            </div>
          </label>
        </div>
      </Section>

      {/* Summary */}
      <Section icon={faSlidersH} iconClass="text-slate-600" title="Full Summary" open={expanded.summary} onToggle={() => toggleSection('summary')}>
        <div>
          <div className="font-semibold text-gray-900 mb-1">Sidebar Sections</div>
          <div>
            {summary.sidebar.length > 0 ? summary.sidebar.join(', ') : 'None'}
          </div>
        </div>
        <div>
          <div className="font-semibold text-gray-900 mb-1">Till Controls</div>
          <div>{summary.till.join(' | ')}</div>
        </div>
        <div>
          <div className="font-semibold text-gray-900 mb-1">Cards, Cart and Sidebar</div>
          <div>{summary.sizes.join(' | ')}</div>
        </div>
        <div>
          <div className="font-semibold text-gray-900 mb-1">Complete Payment</div>
          <div>{summary.payment.join(' | ')}</div>
        </div>
        <div>
          <div className="font-semibold text-gray-900 mb-1">System</div>
          <div>{summary.system.join(' | ')}</div>
        </div>
        <div>
          <div className="font-semibold text-gray-900 mb-1">Login Page</div>
          <div>{summary.login.join(' | ')}</div>
        </div>
      </Section>
    </SettingsPage>
  );
}
