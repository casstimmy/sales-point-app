/**
 * The look of every keypad on the till: payment, the cart's quantity and discount, opening and
 * closing the till, and the form fields.
 *
 * Dark digits on white keys, and white words on dark keys, all well above the 4.5 to 1 contrast that
 * small text needs. The action keys use fixed colours because the store's colour theme changes the
 * till's green, orange and red, and in some themes white words could not be read on them.
 */
const key =
  "select-none rounded-lg border-2 font-bold transition-all duration-75 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-1 focus-visible:outline-amber-400";

/** Behind the keys, so each one stands out */
export const keypadTray = "rounded-xl bg-primary-800 p-2";

export const keyStyles = {
  digit: `${key} border-neutral-500 bg-white text-neutral-900 shadow-sm hover:bg-primary-100 active:bg-primary-200`,
  erase: `${key} border-white/70 bg-[#c2410c] text-white hover:bg-[#9a3412]`,
  clear: `${key} border-white/70 bg-[#b91c1c] text-white hover:bg-[#991b1b]`,
  close: `${key} border-white/70 bg-neutral-700 text-white hover:bg-neutral-800`,
  confirm: `${key} border-white/70 bg-[#15803d] text-white hover:bg-[#166534]`,
};

/** The number being typed */
export const keypadDisplay = "rounded-lg border-2 border-neutral-500 bg-white text-right";
