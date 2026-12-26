/**
 * Whether this till's location is the Hotel, where the front desk (HOTEL tab) is. Same rule as the
 * server (getHotelLocation in lib/hotelDesk.js), which has the final say.
 */
export function isHotelLocation(location) {
  if (!location) return false;
  return /hotel/i.test(String(location.name || "")) || location.publicSite === "hotel";
}
