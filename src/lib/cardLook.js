/**
 * Turns the sizes in System Settings into what the screen uses: CSS numbers set on MENU's grids and on
 * the cart, which the cards and lines inside multiply their own sizes by (see "Sizes from System
 * Settings" in styles/globals.css).
 */

/** [lowest, highest, step] for each setting. */
export const LIMITS = { size: [60, 200, 5], text: [80, 180, 5], gap: [0, 40, 2], buttons: [70, 150, 5] };
export const MOST_PER_ROW = 8;

// Cards in a row at the standard size, from a phone up to a wide screen (640, 768, 1024, 1280 pixels)
const STANDARD_ROWS = {
  categoryCards: [2, 3, 4, 5, 6],
  productCards: [2, 3, 3, 4, 5],
};

const within = (value, [low, high], standard) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : standard;
};
const share = (value, limits) => String(within(value, limits, 100) / 100);

/** For a grid of cards. kind: "categoryCards" or "productCards". */
export function gridLook(kind, cards = {}) {
  const chosen = Math.round(within(cards.perRow, [0, MOST_PER_ROW], 0));
  const size = within(cards.size, LIMITS.size, 100);
  // Bigger cards need fewer in a row. A phone is too narrow for more than 3.
  const rows = STANDARD_ROWS[kind].map((standard, index) => (chosen ? (index ? chosen : Math.min(3, chosen)) : Math.max(1, Math.round((standard * 100) / size))));
  return {
    ...Object.fromEntries(rows.map((count, index) => [`--cols-${index}`, String(count)])),
    "--gap": `${within(cards.gap, LIMITS.gap, 8)}px`,
    "--size": share(size, LIMITS.size),
    "--text": share(cards.text, LIMITS.text),
  };
}

/** For the cart, with the class "cart-look", which holds a phone's cart to the standard size at most. */
export const cartLook = (cart = {}) => ({
  "--gap": `${within(cart.gap, LIMITS.gap, 0)}px`,
  "--cart-size": share(cart.size, LIMITS.size),
  "--cart-text": share(cart.text, LIMITS.text),
  "--cart-buttons": share(cart.buttons, LIMITS.buttons),
});
