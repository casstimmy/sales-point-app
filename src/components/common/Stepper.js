/**
 * − number + for touch screens. Tapping the number opens a keypad, which a keyboard can also type
 * into; with `max` it has an "All" button and never goes over. The value is text: "" is nothing.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDeleteLeft, faMinus, faPlus } from "@fortawesome/free-solid-svg-icons";

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};
const show = (value) => toNumber(value).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const KEYS = ["7", "8", "9", "4", "5", "6", "1", "2", "3"];

function Keypad({ value, min, max, title, hint, decimals, onSave, onClose }) {
  const [text, setText] = useState(toNumber(value) ? String(value) : "");
  // The first key replaces the number that was there
  const fresh = useRef(true);
  const amount = toNumber(text);
  const over = max !== undefined && amount > max;
  const under = amount < min;

  const press = (key) => {
    const current = fresh.current ? "" : text;
    fresh.current = false;
    if (key === "." && (!decimals || current.includes("."))) return;
    const next = key === "." && !current ? "0." : `${current}${key}`.replace(/^0+(?=\d)/, "");
    if (next.length <= 7) setText(next);
  };
  const erase = () => {
    fresh.current = false;
    setText(text.slice(0, -1));
  };
  const save = () => {
    if (over || under) return;
    onSave(amount ? String(amount) : "");
    onClose();
  };

  // A keyboard types into it too; only the newest handler is used
  const onKey = useRef(null);
  onKey.current = (event) => {
    if (/^[0-9.]$/.test(event.key)) press(event.key);
    else if (event.key === "Backspace") erase();
    else if (event.key === "Enter") save();
    else if (event.key === "Escape") onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    const listen = (event) => onKey.current(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, []);

  const keyClass = "flex h-14 items-center justify-center rounded-lg border border-gray-300 bg-white text-xl font-semibold text-gray-900 active:scale-95 active:bg-gray-100";
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-xs overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="border-b border-gray-200 px-4 py-3">
          <p className="text-base font-bold text-gray-900">{title}</p>
          {hint && <p className="text-sm text-gray-600">{hint}</p>}
        </div>
        <div className="space-y-3 p-4">
          <div className={`flex h-16 items-center justify-center rounded-lg border-2 text-4xl font-bold tabular-nums ${over ? "border-red-500 text-red-700" : "border-cyan-600 text-gray-900"}`} aria-live="polite">
            {text || <span className="text-gray-300">0</span>}
          </div>
          {over && <p className="text-center text-sm font-semibold text-red-700">Only {show(max)} available</p>}
          <div className="grid grid-cols-3 gap-2">
            {KEYS.map((key) => (
              <button key={key} type="button" onClick={() => press(key)} className={keyClass}>
                {key}
              </button>
            ))}
            {decimals ? (
              <button type="button" onClick={() => press(".")} className={keyClass} aria-label="Point">
                .
              </button>
            ) : (
              <button type="button" onClick={() => { fresh.current = false; setText(""); }} className={`${keyClass} !text-sm`}>
                Clear
              </button>
            )}
            <button type="button" onClick={() => press("0")} className={keyClass}>
              0
            </button>
            <button type="button" onClick={erase} className={keyClass} aria-label="Erase">
              <FontAwesomeIcon icon={faDeleteLeft} className="h-5 w-5" />
            </button>
          </div>
          {max !== undefined && max > 0 && (
            <button type="button" onClick={() => { fresh.current = true; setText(String(max)); }} className="h-11 w-full rounded-lg bg-gray-100 text-sm font-semibold text-gray-800 active:scale-[0.98]">
              All {show(max)}
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={onClose} className="h-12 rounded-lg border border-gray-300 bg-white text-base font-semibold text-gray-700">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={over || under} className="h-12 rounded-lg bg-cyan-600 text-base font-bold text-white hover:bg-cyan-700 disabled:opacity-40">
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function Stepper({ value, onChange, min = 0, max, disabled, label, title = label, hint, decimals = false }) {
  const [open, setOpen] = useState(false);
  const current = toNumber(value);
  const set = (next) => {
    const bounded = Math.max(min, max !== undefined ? Math.min(max, next) : next);
    onChange(bounded ? String(bounded) : "");
  };
  const buttonClass = "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 active:scale-95 disabled:opacity-30";
  return (
    <div className="inline-flex items-center gap-1.5">
      <button type="button" disabled={disabled || current <= min} onClick={() => set(current - 1)} className={buttonClass} aria-label={`Less ${label}`}>
        <FontAwesomeIcon icon={faMinus} className="h-4 w-4" />
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-label={`${label}: ${show(value)}. Tap to type a number`}
        className={`flex h-11 w-[4.5rem] shrink-0 items-center justify-center rounded-lg border-2 bg-white px-1 text-lg font-bold tabular-nums disabled:bg-gray-50 ${
          current ? "border-cyan-600 text-gray-900" : "border-gray-300 text-gray-400"
        }`}
      >
        {show(value)}
      </button>
      <button type="button" disabled={disabled || (max !== undefined && current >= max)} onClick={() => set(current + 1)} className={buttonClass} aria-label={`More ${label}`}>
        <FontAwesomeIcon icon={faPlus} className="h-4 w-4" />
      </button>
      {open && <Keypad value={value} min={min} max={max} title={title} hint={hint} decimals={decimals} onSave={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}
