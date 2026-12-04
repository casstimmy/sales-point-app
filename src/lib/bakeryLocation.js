/**
 * Whether this till's location is the bakery (Warehouse) location, where bakery
 * batch out is done. Same rule as the server (getBakeryLocation in lib/bakery.js):
 * a location called "Warehouse" (or containing it), else the store website's location.
 * The server has the final say; this only decides whether to show the BAKERY tab.
 */
export function isBakeryLocation(location) {
  if (!location) return false;
  return /warehouse/i.test(String(location.name || "")) || location.publicSite === "store";
}
