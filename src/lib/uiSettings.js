const STORAGE_KEY = 'uiSettings';

export const DIRECTOR_MEMO_ACCOUNT_OPTIONS = [
  {
    value: 'catherine-ashenuga-farrer',
    label: 'Catherine Ashenuga Farrer',
  },
  {
    value: 'paul-farrer',
    label: 'Paul Farrer',
  },
];

export const defaultUiSettings = {
  sidebarSections: {
    print: false,
    stock: false,
    apps: false,
  },
  adminControls: {
    openTillCashEntry: false,
    adjustFloat: false,
  },
  cartPanelButtons: {
    print: true,
    adjust: true,
    delete: true,
    hold: true,
    pay: true,
  },
  // How MENU's cards and the cart's lines look. size, text and buttons are percentages of the standard
  // look, gap is in pixels, and perRow 0 means as many as fit. See lib/cardLook.js.
  categoryCards: { perRow: 0, size: 100, text: 100, gap: 12, pictures: true },
  productCards: { perRow: 0, size: 100, text: 100, gap: 8, pictures: true, stock: true },
  cartLines: { size: 100, text: 100, gap: 0, buttons: 100 },
  layout: {
    sidebarWidth: 'standard', // compact | standard | wide
    cartPanelWidth: 'standard', // compact | standard | wide
    contentDensity: 'comfortable', // compact | comfortable | spacious
  },
  payment: {
    scale: 'standard', // compact | standard | large
    contentSize: 'standard', // compact | standard | large
    keypadSize: 'standard', // compact | standard | large
    quickAmounts: {
      500: false,
      1000: false,
      2000: false,
      5000: false,
      10000: false,
      20000: false,
      50000: false,
      exact: false,
    },
  },
  system: {
    contentScale: 100, // percentage (60 - 150) — scales content for screens where resolution can't be adjusted
    textScale: 100, // percentage (80 - 150) — scales the writing on every screen
    showPrintPreview: true, // receipt shown before printing, on tills that have not chosen in Printer Settings
    autoRefreshProducts: true, // auto-refresh product quantities after each sale when online
    directorMemoAccount: {
      active: false,
      selected: DIRECTOR_MEMO_ACCOUNT_OPTIONS[0].value,
    },
  },
  login: {
    showExitButton: true, // show/hide EXIT button on login page
    showClockInOut: true, // show/hide clock in/out button on login page
    visibleLocationIds: [], // empty = show all locations; populated = show only selected
  },
};

const isObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value);

const mergeDeep = (base, override) => {
  if (!isObject(base)) return override;
  const next = { ...base };

  if (!isObject(override)) {
    return next;
  }

  Object.keys(override).forEach((key) => {
    if (isObject(base[key]) && isObject(override[key])) {
      next[key] = mergeDeep(base[key], override[key]);
    } else if (override[key] !== undefined) {
      next[key] = override[key];
    }
  });

  return next;
};

export const getUiSettings = () => {
  if (typeof window === 'undefined') {
    return { ...defaultUiSettings };
  }

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      return { ...defaultUiSettings };
    }

    const parsed = JSON.parse(stored);
    return mergeDeep(defaultUiSettings, parsed);
  } catch (err) {
    console.warn('Failed to load UI settings, using defaults.', err);
    return { ...defaultUiSettings };
  }
};

export const saveUiSettings = (settings) => {
  if (typeof window === 'undefined') {
    return settings;
  }

  const merged = mergeDeep(defaultUiSettings, settings || {});
  localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  window.dispatchEvent(
    new CustomEvent('uiSettings:updated', { detail: merged })
  );
  return merged;
};

