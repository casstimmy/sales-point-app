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
  };
}

/** The guest and dates a room carries in the cart, from date keys (YYYY-MM-DD). */
export function toReservationDetails({ guestName, phone, checkIn, checkOut, notes, adults, bookingId, arrived }) {
  return {
    guestName,
    guestPhone: phone || "",
    checkInAt: new Date(`${checkIn}T00:00:00.000Z`).toISOString(),
    checkOutAt: new Date(`${checkOut}T00:00:00.000Z`).toISOString(),
    notes: notes || "",
    adults: adults || 1,
    bookingId: bookingId || "",
    arrived: Boolean(arrived),
  };
}

/**
 * Nights in a room booking, which is the quantity the room is sold at: its price is for one night.
 * The day of leaving isn't a night. 0 when the booking has no dates.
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