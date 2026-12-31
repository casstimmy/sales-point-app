export const ROOM_PRODUCT_TYPE = "room";
export const ROOM_STATUSES = {
  AVAILABLE: "available",
  RESERVED: "reserved",
  OCCUPIED: "occupied",
};

function asTrimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function toIsoString(value) {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

/** When guests leave, unless an admin sets another time. HH:MM, Lagos time. */
export const DEFAULT_CHECK_OUT_TIME = "12:00";
export const isClockTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));

export function normalizeRoomStatus(value) {
  const normalized = asTrimmedString(value).toLowerCase();
  if (normalized === ROOM_STATUSES.RESERVED) return ROOM_STATUSES.RESERVED;
  if (normalized === ROOM_STATUSES.OCCUPIED) return ROOM_STATUSES.OCCUPIED;
  return ROOM_STATUSES.AVAILABLE;
}

export function isRoomProduct(entity = {}) {
  return asTrimmedString(entity?.productType || entity?.itemType).toLowerCase() === ROOM_PRODUCT_TYPE;
}

export function isRoomUnavailable(entity = {}) {
  return isRoomProduct(entity) && normalizeRoomStatus(entity?.roomStatus) !== ROOM_STATUSES.AVAILABLE;
}

export function getRoomReservationDetails(entity = {}) {
  const source = entity?.reservationDetails && typeof entity.reservationDetails === "object"
    ? entity.reservationDetails
    : entity?.currentBooking && typeof entity.currentBooking === "object"
      ? entity.currentBooking
      : {};

  return {
    guestName: asTrimmedString(source.guestName || source.customerName),
    guestPhone: asTrimmedString(source.guestPhone || source.phone),
    checkInAt: toIsoString(source.checkInAt || source.checkInDate),
    checkOutAt: toIsoString(source.checkOutAt || source.checkOutDate),
    notes: asTrimmedString(source.notes),
    adults: Math.max(1, Math.round(Number(source.adults) || 1)),
    // The stay this pays for, when it is already on the hotel desk
    bookingId: asTrimmedString(source.bookingId),
    // The guest is taking the room now, not coming later
    arrived: source.arrived === true,
    // The price of a night, and what is left to pay after this payment (0 when it is all paid)
    rate: Math.max(0, Number(source.rate) || 0),
    balance: Math.max(0, Number(source.balance) || 0),
  };
}

/** The guest and dates a room carries in the cart, from date keys (YYYY-MM-DD). */
export function toReservationDetails({ guestName, phone, checkIn, checkOut, notes, adults, bookingId, arrived, rate, balance }) {
  return {
    guestName,
    guestPhone: phone || "",
    checkInAt: new Date(`${checkIn}T00:00:00.000Z`).toISOString(),
    checkOutAt: new Date(`${checkOut}T00:00:00.000Z`).toISOString(),
    notes: notes || "",
    adults: adults || 1,
    bookingId: bookingId || "",
    arrived: Boolean(arrived),
    rate: rate || 0,
    balance: balance || 0,
  };
}

/** How many nights an amount pays for at this rate, or 0 when it isn't a number of whole nights. */
export function wholeNights(amount, rate) {
  const nights = rate > 0 ? Math.round(amount / rate) : 0;
  return Math.abs(nights * rate - amount) < 1 ? nights : 0;
}

/** How an amount towards a stay goes on a sale: by the night when it is whole nights, else as one amount. */
export function roomCharge(amount, rate) {
  const nights = wholeNights(amount, rate);
  return nights ? { price: rate, quantity: nights } : { price: amount, quantity: 1 };
}

/**
 * Nights in a room booking, which is the quantity a room paid in full is sold at: its price is for one
 * night. The day of leaving isn't a night. 0 when the booking has no dates.
 */
export function getRoomNights(entity = {}) {
  const { checkInAt, checkOutAt } = getRoomReservationDetails(entity);
  if (!checkInAt || !checkOutAt) return 0;
  const nights = Math.round((new Date(checkOutAt) - new Date(checkInAt)) / (24 * 60 * 60 * 1000));
  return Math.max(1, nights);
}

export function hasCompleteRoomReservation(entity = {}) {
  const reservation = getRoomReservationDetails(entity);
  return Boolean(
    reservation.guestName &&
      reservation.checkInAt &&
      reservation.checkOutAt
  );
}

export function getRoomStatusLabel(status) {
  switch (normalizeRoomStatus(status)) {
    case ROOM_STATUSES.RESERVED:
      return "Reserved";
    case ROOM_STATUSES.OCCUPIED:
      return "Occupied";
    default:
      return "Available";
  }
}

export function getRoomReservationDateRange(entity = {}) {
  const reservation = getRoomReservationDetails(entity);
  if (!reservation.checkInAt || !reservation.checkOutAt) return "";

  const checkInDate = new Date(reservation.checkInAt);
  const checkOutDate = new Date(reservation.checkOutAt);
  if (Number.isNaN(checkInDate.getTime()) || Number.isNaN(checkOutDate.getTime())) {
    return "";
  }

  const day = (date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
  return `${day(checkInDate)} to ${day(checkOutDate)}`;
}