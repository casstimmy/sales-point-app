/**
 * Whether this till's location is the Hotel, where rooms are looked after (the Rooms category and the
 * RESERVATIONS tab). Same rule as the server (getHotelLocation in lib/hotelDesk.js), which has the
 * final say.
 */
export function isHotelLocation(location) {
  if (!location) return false;
  return /hotel/i.test(String(location.name || "")) || location.publicSite === "hotel";
}
