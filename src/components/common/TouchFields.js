/**
 * Form fields for the till's touch screen: tapping one opens the on-screen keyboard or keypad. A real
 * keyboard types into those too.
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import AlphaKeyboardModal from "./AlphaKeyboardModal";
import NumKeypad from "./NumKeypad";

const fieldClass = "w-full rounded-xl border border-neutral-300 !px-3 !py-2.5 text-base outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100";
const digitsOf = (value, max = 11) => String(value || "").replace(/\D/g, "").slice(0, max);

/** 08012345678 as 0801 234 5678 */
export const showPhone = (value) => {
  const digits = digitsOf(value);
  return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7)].filter(Boolean).join(" ");
};

export function Field({ label, children, group = false }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="block min-w-0">
      <span className="mb-1 block text-sm font-semibold text-neutral-700">{label}</span>
      {children}
    </Tag>
  );
}

export function TextField({ label, value, onChange, placeholder = "", lines = 1 }) {
  const [open, setOpen] = useState(false);
  const Box = lines > 1 ? "textarea" : "input";
  return (
    <>
      <Field label={label}>
        <Box readOnly value={value} rows={lines > 1 ? lines : undefined} placeholder={placeholder} onClick={() => setOpen(true)} className={`${fieldClass} cursor-pointer`} />
      </Field>
      {/* Outside the form, so its keys don't submit it */}
      {open &&
        createPortal(
          <AlphaKeyboardModal
            isOpen
            value={value}
            title={label}
            placeholder={placeholder || "Type here..."}
            valueLabel={label}
            submitLabel="DONE"
            onChange={onChange}
            onClose={() => setOpen(false)}
            onSubmit={() => setOpen(false)}
          />,
          document.body
        )}
    </>
  );
}

/** Digits typed on a keypad. value: only the digits; show: how they read. */
function DigitsField({ label, value, onChange, show, max, placeholder, hint }) {
  const [open, setOpen] = useState(false);
  const press = (event) => {
    if (/^\d$/.test(event.key)) onChange(digitsOf(value + event.key, max));
    else if (event.key === "Backspace") onChange(value.slice(0, -1));
    else if (event.key === "Enter" || event.key === "Escape") setOpen(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <>
      <Field label={label}>
        <input readOnly value={show(value)} placeholder={placeholder} onClick={() => setOpen(true)} className={`${fieldClass} cursor-pointer`} />
      </Field>
      {open &&
        createPortal(
        <div role="dialog" aria-label={label} tabIndex={-1} ref={(node) => node?.focus()} onKeyDown={press} className="fixed inset-0 z-[85] flex items-end justify-center bg-black/60 p-3 outline-none sm:items-center">
          <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="border-b border-neutral-200 bg-gradient-to-r from-cyan-700 to-cyan-800 px-4 py-3 text-base font-bold text-white">{label}</div>
            <div className="space-y-4 p-4">
              <NumKeypad value={value} displayValue={show(value)} onChange={(next) => onChange(digitsOf(next, max))} placeholder={hint} />
              <button type="button" onClick={() => setOpen(false)} className="w-full rounded-lg bg-cyan-600 py-3 text-base font-bold text-white hover:bg-cyan-700">
                Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

export const PhoneField = (props) => <DigitsField {...props} show={showPhone} max={11} placeholder="0801 234 5678" hint="Phone number" />;

/** An amount in whole naira, as its digits. */
export const MoneyField = ({ hint = "Amount", ...props }) => (
  <DigitsField {...props} show={(value) => (value ? `₦${Number(value).toLocaleString("en-NG")}` : "")} max={9} placeholder="₦0" hint={hint} />
);

/** One of a few choices, side by side. options: [value, label][] */
export function Choice({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-neutral-100 p-1">
      {options.map(([option, text]) => (
        <button
          key={text}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={`rounded-lg px-2 py-2.5 text-base font-semibold ${value === option ? "bg-white text-cyan-800 shadow" : "text-neutral-600"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export const DateField = ({ label, ...props }) => (
  <Field label={label}>
    <input
      type="date"
      onClick={(event) => {
        try {
          event.currentTarget.showPicker?.();
        } catch {
          // The picker opens from its own button instead
        }
      }}
      className={fieldClass}
      {...props}
      onChange={(event) => props.onChange(event.target.value)}
    />
  </Field>
);
