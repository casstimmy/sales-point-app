/**
 * What the settings pages are made of (System Settings, Printer Settings), so they look and work the
 * same: the page with its header, sections that open and close, the controls, and the Save bar.
 */
import { useRouter } from "next/router";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faChevronDown, faChevronRight, faCircleCheck, faCircleInfo, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";

/* ------------------------------------------------------------------ page */

/** badge: something beside the title. saveBar: a <SaveBar>. */
export function SettingsPage({ title, intro, badge, saveBar, children }) {
  const router = useRouter();
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 sm:p-6">
      <button type="button" onClick={() => router.back()} className="flex items-center gap-2 rounded bg-gray-200 px-4 py-2 text-gray-700 transition hover:bg-gray-300">
        <FontAwesomeIcon icon={faArrowLeft} className="h-4 w-4" />
        Back
      </button>
      <div className="overflow-hidden rounded-lg bg-white shadow-lg">
        <div className="bg-gradient-to-r from-slate-700 to-slate-800 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-white sm:text-3xl">{title}</h1>
            {badge}
          </div>
          <p className="mt-2 text-slate-200">{intro}</p>
        </div>
        <div className="space-y-4 p-3 sm:space-y-6 sm:p-6">{children}</div>
      </div>
      {saveBar}
    </div>
  );
}

export function Section({ icon, iconClass = "text-cyan-700", title, open, onToggle, children }) {
  return (
    <section className="overflow-hidden rounded-lg border border-gray-200">
      <h2 className="m-0">
        <button type="button" onClick={onToggle} aria-expanded={Boolean(open)} className="flex w-full items-center gap-3 !rounded-none bg-gray-50 px-4 py-4 text-left !text-base font-semibold text-gray-800 hover:bg-gray-100 sm:px-5">
          <FontAwesomeIcon icon={icon} className={`h-5 w-5 shrink-0 ${iconClass}`} />
          {title}
          <FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} className="ml-auto h-4 w-4 shrink-0" />
        </button>
      </h2>
      {open && <div className="space-y-4 bg-white p-4 sm:p-5">{children}</div>}
    </section>
  );
}

/**
 * Always in reach, however far down the page.
 * status: { text, bad } after saving. children: more buttons, before Reset and Save.
 */
export function SaveBar({ isChanged, saving, status, onSave, onReset, children }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-gray-200 bg-white p-2 text-sm shadow-lg sm:p-3 xl:gap-3 xl:text-base">
      <span role="status" className={`mr-auto ${children ? "basis-full empty:hidden lg:basis-auto lg:empty:block" : ""} text-sm font-semibold ${status.bad ? "text-red-700" : isChanged ? "text-amber-800" : "text-green-700"}`}>
        {isChanged && !status.bad ? "Changes not saved yet" : status.text}
      </span>
      {children}
      <button type="button" onClick={onReset} disabled={saving} aria-label="Reset Defaults" className="rounded bg-gray-200 px-3 py-2.5 text-gray-800 transition hover:bg-gray-300 xl:px-5">
        Reset<span className="hidden sm:inline"> Defaults</span>
      </button>
      <button type="button" onClick={onSave} disabled={saving || (!isChanged && !status.bad)} aria-label="Save Settings" className="rounded bg-blue-600 px-4 py-2.5 font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50 xl:px-8">
        {saving ? "Saving..." : "Save"}
        {!saving && <span className="hidden sm:inline"> Settings</span>}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ controls */

export const inputClass = "w-full rounded border border-gray-300 p-2 focus:ring-2 focus:ring-blue-500";
export const plainButton = "border border-gray-300 bg-white text-gray-800 hover:bg-gray-50";

export const Hint = ({ children }) => <p className="text-sm text-gray-600">{children}</p>;

/** A label over whatever it names. */
export const Labelled = ({ label, hint, children }) => (
  <label className="block">
    <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-sm text-gray-600">{hint}</span>}
  </label>
);

/** Buttons side by side, one of them chosen. options: [{ value, label }] */
export function Choice({ label, options, value, onChange }) {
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

/** One of several, each with a line about it. options: [{ value, label, description }] */
export function DescribedChoice({ label, options, value, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} className="space-y-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={`flex w-full items-start gap-3 rounded-lg border-2 p-3 text-left ${option.value === value ? "border-cyan-700 bg-cyan-50" : "border-gray-200 bg-white hover:bg-gray-50"}`}
        >
          <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${option.value === value ? "border-cyan-700" : "border-gray-400"}`}>
            {option.value === value && <span className="h-2 w-2 rounded-full bg-cyan-700" />}
          </span>
          <span className="min-w-0">
            <span className="block font-semibold text-gray-800">{option.label}</span>
            <span className="block text-sm font-normal text-gray-600">{option.description}</span>
          </span>
        </button>
      ))}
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

export const Tick = ({ label, hint, checked, onChange }) => (
  <label className="flex cursor-pointer items-start gap-3 py-1">
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 shrink-0" />
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-gray-700">{label}</span>
      {hint && <span className="block text-sm text-gray-600">{hint}</span>}
    </span>
  </label>
);

const NOTICES = {
  good: { icon: faCircleCheck, look: "border-green-200 bg-green-50 text-green-900" },
  bad: { icon: faTriangleExclamation, look: "border-amber-300 bg-amber-50 text-amber-950" },
  info: { icon: faCircleInfo, look: "border-cyan-200 bg-cyan-50 text-cyan-950" },
};

/** How something stands. kind: "good", "bad" or "info". children: a button for it. */
export function Notice({ kind = "info", text, children }) {
  const { icon, look } = NOTICES[kind];
  return (
    <div role="status" className={`flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm font-semibold ${look}`}>
      <FontAwesomeIcon icon={icon} className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 basis-48">{text}</span>
      {children}
    </div>
  );
}
