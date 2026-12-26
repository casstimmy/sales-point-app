/**
 * System Settings: how big MENU's cards and the cart's lines are, how far apart, and how many fit in a
 * row. The cards here are the real ones, drawn with the sizes being chosen; the cart beside the page
 * follows too. Nothing is kept until it is saved.
 */
import { useState } from "react";
import { LIMITS, MOST_PER_ROW } from "../../lib/cardLook";
import { defaultUiSettings } from "../../lib/uiSettings";
import { CardGrid, CategoryCard, ProductCard } from "./MenuCards";

const PRESETS = [
  {
    label: "Compact",
    contentDensity: "compact",
    categoryCards: { size: 70, text: 90, gap: 6 },
    productCards: { size: 85, text: 95, gap: 4 },
    cartLines: { size: 75, text: 95, gap: 0, buttons: 80 },
  },
  {
    label: "Standard",
    contentDensity: "comfortable",
    categoryCards: { size: 100, text: 100, gap: 12 },
    productCards: { size: 100, text: 100, gap: 8 },
    cartLines: { size: 100, text: 100, gap: 0, buttons: 100 },
  },
  {
    label: "Large",
    contentDensity: "spacious",
    categoryCards: { size: 125, text: 120, gap: 16 },
    productCards: { size: 130, text: 130, gap: 14 },
    cartLines: { size: 150, text: 120, gap: 6, buttons: 120 },
  },
];
const GROUPS = ["categoryCards", "productCards", "cartLines"];
const matches = (preset, settings) => GROUPS.every((group) => Object.entries(preset[group]).every(([key, value]) => settings[group][key] === value) && !settings[group].perRow);

const PER_ROW = [{ value: 0, label: "Auto" }, ...Array.from({ length: MOST_PER_ROW - 1 }, (_, index) => ({ value: index + 2, label: String(index + 2) }))];
const WIDTHS = [
  { value: "compact", label: "Narrow" },
  { value: "standard", label: "Standard" },
  { value: "wide", label: "Wide" },
];

const SAMPLE_CATEGORIES = ["Bakery", "Drinks", "Food", "Wine"].map((name) => ({ _id: name, name }));
const SAMPLE_PRODUCTS = [
  { _id: "1", name: "Bottled water", salePriceIncTax: 300, quantity: 48 },
  { _id: "2", name: "Large sliced bread", salePriceIncTax: 1800, quantity: 4 },
  { _id: "3", name: "Meat pie", salePriceIncTax: 900, quantity: 0 },
  { _id: "4", name: "Jollof rice with chicken", salePriceIncTax: 4500, quantity: 12 },
];
/** The till's own categories or products, so the preview looks like its MENU. */
function readCached(key, samples) {
  try {
    const found = JSON.parse(localStorage.getItem(key) || "[]").filter((entry) => entry?.name && entry.productType !== "room");
    return found.length ? found.slice(0, 8) : samples;
  } catch {
    return samples;
  }
}

/* ------------------------------------------------------------------ controls */

const plainButton = "border border-gray-300 bg-white text-gray-800 hover:bg-gray-50";

function Choice({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1 text-sm font-semibold text-gray-700">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.label}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={`h-10 min-w-10 rounded-lg px-3 text-sm font-semibold ${option.value === value ? "bg-cyan-700 text-white" : plainButton}`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** − slider + for a size. limits: [lowest, highest, step]. */
export function SizeControl({ label, value, unit = "%", limits: [low, high, step], onChange }) {
  const change = (by) => onChange(Math.min(high, Math.max(low, value + by)));
  const nudge = `h-10 w-10 shrink-0 rounded-lg text-xl font-bold disabled:opacity-40 ${plainButton}`;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm font-semibold text-gray-700">
        <span>{label}</span>
        <span>
          {value}
          {unit}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" aria-label={`${label}: less`} disabled={value <= low} onClick={() => change(-step)} className={nudge}>
          −
        </button>
        <input type="range" aria-label={label} min={low} max={high} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="min-w-0 flex-1 cursor-pointer !border-0 !p-0 accent-cyan-700 !shadow-none" />
        <button type="button" aria-label={`${label}: more`} disabled={value >= high} onClick={() => change(step)} className={nudge}>
          +
        </button>
      </div>
    </div>
  );
}

const Tick = ({ label, checked, onChange }) => (
  <label className="flex cursor-pointer items-center gap-3 py-1">
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span className="text-sm font-semibold text-gray-700">{label}</span>
  </label>
);

function Group({ title, onReset, preview, children }) {
  return (
    <section className="space-y-4 border-t border-gray-200 pt-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-bold text-gray-900">{title}</h3>
        <button type="button" onClick={onReset} className="text-sm font-semibold text-cyan-800 underline">
          Back to standard
        </button>
      </div>
      {preview}
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ the section */

/** onChange(group, changes) puts changes into settings[group]. */
export default function SizeSettings({ settings, onChange }) {
  const [categories] = useState(() => readCached("cachedCategories", SAMPLE_CATEGORIES));
  const [products] = useState(() => readCached("cachedProducts", SAMPLE_PRODUCTS));
  const { categoryCards, productCards, cartLines, layout } = settings;
  const size = (group, key, label) => <SizeControl label={label} value={settings[group][key]} unit={key === "gap" ? "px" : "%"} limits={LIMITS[key]} onChange={(value) => onChange(group, { [key]: value })} />;
  const perRow = (group) => (
    <div className="md:col-span-2">
      <Choice label="Cards in a row" options={PER_ROW} value={settings[group].perRow} onChange={(value) => onChange(group, { perRow: value })} />
    </div>
  );
  const tick = (group, key, label) => <Tick label={label} checked={settings[group][key]} onChange={(value) => onChange(group, { [key]: value })} />;
  const reset = (group) => () => onChange(group, defaultUiSettings[group]);
  const frame = "max-h-80 overflow-y-auto rounded-lg border border-dashed border-gray-300 bg-neutral-50 p-3";

  return (
    <div className="space-y-6">
      <Choice
        label="Everything at once"
        options={PRESETS.map((preset) => ({ value: preset, label: preset.label }))}
        value={PRESETS.find((preset) => matches(preset, settings))}
        onChange={(preset) => {
          GROUPS.forEach((group) => onChange(group, { ...preset[group], ...(group === "cartLines" ? {} : { perRow: 0 }) }));
          onChange("layout", { contentDensity: preset.contentDensity });
        }}
      />

      <Group
        title="Product cards"
        onReset={reset("productCards")}
        preview={
          <div className={frame}>
            <CardGrid kind="productCards" settings={settings}>
              {products.map((product) => (
                <ProductCard key={product._id} product={product} look={productCards} />
              ))}
            </CardGrid>
          </div>
        }
      >
        {perRow("productCards")}
        {size("productCards", "size", "Card size")}
        {size("productCards", "gap", "Gap between cards")}
        {size("productCards", "text", "Name and price size")}
        <div>
          {tick("productCards", "pictures", "Show pictures")}
          {tick("productCards", "stock", "Show how many are left")}
        </div>
      </Group>

      <Group
        title="Category cards"
        onReset={reset("categoryCards")}
        preview={
          <div className={frame}>
            <CardGrid kind="categoryCards" settings={settings}>
              {categories.map((category) => (
                <CategoryCard key={category._id || category.name} category={category} pictures={categoryCards.pictures} />
              ))}
            </CardGrid>
          </div>
        }
      >
        {perRow("categoryCards")}
        {size("categoryCards", "size", "Card size")}
        {size("categoryCards", "gap", "Gap between cards")}
        {size("categoryCards", "text", "Name size")}
        {tick("categoryCards", "pictures", "Show pictures")}
      </Group>

      <Group
        title="Cart"
        onReset={() => {
          onChange("cartLines", defaultUiSettings.cartLines);
          onChange("layout", { cartPanelWidth: defaultUiSettings.layout.cartPanelWidth });
        }}
        preview={<p className="text-sm text-gray-700">The cart beside this page changes as you choose. Put a product in it to see its lines. On a phone it gets no bigger than standard, so PAY stays in reach.</p>}
      >
        <div className="md:col-span-2">
          <Choice label="Cart width" options={WIDTHS} value={layout.cartPanelWidth} onChange={(value) => onChange("layout", { cartPanelWidth: value })} />
        </div>
        {size("cartLines", "size", "Line height")}
        {size("cartLines", "gap", "Gap between lines")}
        {size("cartLines", "text", "Text size")}
        {size("cartLines", "buttons", "Button size (PAY, HOLD and the rest)")}
      </Group>
    </div>
  );
}
