/**
 * The Hotel's front desk on the till: the rooms board, and checking guests in and out, reserving,
 * changing dates, answering website requests and table reservations. Used by /api/hotel/desk.
 *
 * Money is taken only by selling the room on MENU ("Take payment" puts the unpaid nights in the
 * cart); src/lib/hotelStays.js then puts that sale on the stay.
 */
import { getLagosDayKey, shiftDay, toMoney, toObjectId } from "@/src/lib/bakery";
import {
  atomically,
  closeFinishedStays,
  freeRoomsOf,
  isDayKey,
  isInside,
  lockRoom,
  nightsBetween,
  roomFor,
  stayDate,
  stayIdOf,
  stayKey,
  stayMoney,
  takeRoom,
} from "@/src/lib/hotelStays";

const PAST_DAYS_SHOWN = 14;

export class HotelError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
const refuse = (message, status = 409, details = {}) => {
  throw new HotelError(status, message, details);
};

const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const lagosKey = (date) => (date ? getLagosDayKey(new Date(date)) : "");
const day = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const nightsText = (count) => `${count} ${count === 1 ? "night" : "nights"}`;
const whole = (value, fallback, max = 99) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number >= 0 ? Math.min(max, number) : fallback;
};

/** The Hotel location. Same rule as the inventory app (pickScopeLocation "hotel"). */
export async function getHotelLocation({ Store }) {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite")
    .lean();
  const locations = store?.locations || [];
  const named = (location) => String(location.name || "").trim().toLowerCase();
  const location =
    locations.find((entry) => named(entry) === "hotel") ||
    locations.find((entry) => named(entry).includes("hotel")) ||
    locations.find((entry) => entry.publicSite === "hotel");
  return location ? { _id: String(location._id), name: location.name } : null;
}

/* ------------------------------------------------------------------ the board */

/**
 * Payments taken on the desktop app that haven't reached the stays in the cloud yet, by stay. Without
 * them the desk would ask the guest to pay twice.
 */
async function unsentPayments({ LocalTransaction }) {
  const byStay = new Map();
  if (!LocalTransaction) return byStay;
  const since = new Date(Date.now() - PAST_DAYS_SHOWN * 86400000);
  const sales = await LocalTransaction.find({ createdAt: { $gte: since }, status: { $in: ["completed", "credit"] }, "items.productType": "room" })
    .select("items status")
    .lean();
  for (const sale of sales) {
    for (const item of sale.items) {
      const stayId = item.reservationDetails?.bookingId;
      if (!stayId) continue;
      const nights = Number(item.qty ?? item.quantity) || 0;
      const amount = Number(item.netTotal ?? nights * (Number(item.price) || 0)) || 0;
      byStay.set(stayId, [...(byStay.get(stayId) || []), { saleId: String(sale._id), nights, amount }]);
    }
  }
  return byStay;
}

const withUnsent = (stay, unsent) => {
  const known = new Set((stay.tillSales || []).map((sale) => sale.saleId));
  const extra = (unsent.get(String(stay._id)) || []).filter((sale) => !known.has(sale.saleId));
  return extra.length ? { ...stay, tillSales: [...(stay.tillSales || []), ...extra] } : stay;
};

const describeStay = (stay, roomPrice) => ({
  _id: String(stay._id),
  roomId: stay.roomProduct ? String(stay.roomProduct) : "",
  roomName: stay.roomName || "",
  guestName: stay.guestName,
  phone: stay.phone || "",
  hasEmail: Boolean(stay.email),
  checkIn: stayKey(stay.checkInDate),
  checkOut: stayKey(stay.checkOutDate),
  adults: stay.adults || 1,
  children: stay.children || 0,
  arrivalTime: stay.preferredArrivalTime || "",
  notes: stay.specialRequests || "",
  status: stay.status,
  fromWebsite: stay.source !== "till",
  ...stayMoney(stay, roomPrice),
});

const describeTable = (table) => ({
  _id: String(table._id),
  guestName: table.guestName,
  phone: table.phone,
  hasEmail: Boolean(table.email),
  date: stayKey(table.reservationDate),
  time: table.reservationTime,
  partySize: table.partySize,
  area: table.areaPreference || "",
  occasion: table.occasion || "",
  notes: table.specialRequests || "",
  status: table.status,
});

/** A stay's room: the one it is linked to, else (older website bookings) the one with its name. */
const isFor = (stay, room) =>
  stay.roomProduct ? String(stay.roomProduct) === String(room._id) : String(stay.roomName || "").trim().toLowerCase() === room.name.trim().toLowerCase();

const findRooms = ({ Product }) =>
  Product.find({ productType: "room", isArchived: { $ne: true } })
    .select("name category salePriceIncTax roomStatus currentBooking images")
    .sort({ name: 1 })
    .collation({ locale: "en", numericOrdering: true })
    .lean();

export async function loadBoard(models) {
  await closeFinishedStays(models);
  const today = getLagosDayKey();
  const [rooms, foundStays, tables, unsent] = await Promise.all([
    findRooms(models),
    models.HotelBooking.find({ status: { $in: ["requested", "confirmed"] }, checkOutDate: { $gte: stayDate(shiftDay(today, -PAST_DAYS_SHOWN)) } })
      .sort({ checkInDate: 1, createdAt: 1 })
      .lean(),
    models.HotelTableReservation.find({
      $or: [
        { status: { $in: ["requested", "confirmed"] }, reservationDate: { $gte: stayDate(shiftDay(today, -1)) } },
        { status: "completed", reservationDate: stayDate(today) },
      ],
    })
      .sort({ reservationDate: 1, reservationTime: 1 })
      .lean(),
    unsentPayments(models),
  ]);

  const stays = foundStays.map((stay) => withUnsent(stay, unsent));
  const byId = new Map(stays.map((stay) => [String(stay._id), stay]));
  // A guest still in the room long after their dates isn't in the list above
  const missing = rooms.map(stayIdOf).filter((id) => id && !byId.has(id) && toObjectId(id));
  if (missing.length) {
    for (const stay of await models.HotelBooking.find({ _id: { $in: missing } }).lean()) byId.set(String(stay._id), withUnsent(stay, unsent));
  }

  const inRoom = new Set();
  const board = rooms.map((room) => {
    const taken = ["reserved", "occupied"].includes(room.roomStatus);
    const booking = taken ? room.currentBooking || {} : null;
    const stay = byId.get(stayIdOf(room));
    if (stay) inRoom.add(String(stay._id));
    const checkOut = stay ? stayKey(stay.checkOutDate) : lagosKey(booking?.checkOutAt);
    const next = stays.find((entry) => entry !== stay && entry.status === "confirmed" && stayKey(entry.checkOutDate) > today && isFor(entry, room));
    return {
      _id: String(room._id),
      name: room.name,
      category: room.category || "",
      price: toMoney(room.salePriceIncTax),
      image: room.images?.[0]?.thumb || room.images?.[0]?.full || "",
      status: taken ? room.roomStatus : "available",
      overdue: Boolean(taken && booking.checkOutAt && new Date(booking.checkOutAt) <= new Date()),
      leavingToday: Boolean(taken && checkOut === today),
      guest: taken
        ? {
            name: stay?.guestName || booking.guestName || "",
            phone: stay?.phone || booking.guestPhone || "",
            checkIn: stay ? stayKey(stay.checkInDate) : lagosKey(booking.checkInAt),
            checkOut,
            notes: stay?.specialRequests || booking.notes || "",
          }
        : null,
      // Rooms taken before stays had a record: the till sale's number means it was paid
      stay: stay ? describeStay(stay, room.salePriceIncTax) : null,
      paidBefore: Boolean(taken && !stay && booking.sourceTransactionId),
      next: next ? { _id: String(next._id), guestName: next.guestName, checkIn: stayKey(next.checkInDate), checkOut: stayKey(next.checkOutDate) } : null,
    };
  });

  const priceOf = (stay) => rooms.find((room) => isFor(stay, room))?.salePriceIncTax || 0;
  const waiting = stays.filter((stay) => !inRoom.has(String(stay._id))).map((stay) => describeStay(stay, priceOf(stay)));
  return {
    today,
    rooms: board,
    arrivals: waiting.filter((stay) => stay.status === "confirmed" && stay.checkIn <= today && stay.checkOut > today),
    requests: waiting.filter((stay) => stay.status === "requested"),
    upcoming: waiting.filter((stay) => stay.status === "confirmed" && stay.checkIn > today),
    // Confirmed, but the dates went by without anyone being checked in
    missed: waiting.filter((stay) => stay.status === "confirmed" && stay.checkOut <= today),
    tables: tables.map(describeTable),
  };
}

/* ------------------------------------------------------------------ is the room free */

/** Why a room can't be had for these nights, or "" when it can. */
async function whyTaken(models, room, from, to, exceptId, session) {
  if (to <= from) return "";
  const stays = await models.HotelBooking.find({
    status: "confirmed",
    checkInDate: { $lt: stayDate(to) },
    checkOutDate: { $gt: stayDate(from) },
    ...(exceptId ? { _id: { $ne: toObjectId(exceptId) } } : {}),
  })
    .select("roomProduct roomName guestName checkInDate checkOutDate")
    .session(session || null)
    .lean();
  const clash = stays.find((stay) => isFor(stay, room));
  if (clash) return `${room.name} is booked for ${clash.guestName} from ${day(stayKey(clash.checkInDate))} to ${day(stayKey(clash.checkOutDate))}.`;

  if (!["reserved", "occupied"].includes(room.roomStatus) || (exceptId && stayIdOf(room) === String(exceptId))) return "";
  const booking = room.currentBooking || {};
  const until = lagosKey(booking.checkOutAt);
  const guest = booking.guestName || "a guest";
  // Whoever is in it now still is, whatever their dates say, until they are checked out
  if (from <= getLagosDayKey()) {
    return room.roomStatus === "occupied" ? `${guest} is still in ${room.name}. Check them out first.` : `${room.name} is being held for ${guest}.`;
  }
  return !until || until > from ? `${room.name} is taken by ${guest}${until ? ` until ${day(until)}` : ""}.` : "";
}

export async function checkRoom(models, { roomId, from, to, exceptId }) {
  if (!toObjectId(roomId) || !isDayKey(from) || !isDayKey(to) || to <= from) refuse("Choose a room and its dates.", 400);
  const room = await models.Product.findOne({ _id: toObjectId(roomId), productType: "room" }).select("name roomStatus currentBooking").lean();
  if (!room) refuse("That room wasn't found.", 404);
  return whyTaken(models, room, from, to, exceptId);
}

/* ------------------------------------------------------------------ actions */

const roomOrRefuse = async (models, roomId, session) =>
  (toObjectId(roomId) && (await lockRoom(models, toObjectId(roomId), session))) || refuse("That room wasn't found. Refresh and try again.", 404);

const freeOrRefuse = async (...args) => {
  const reason = await whyTaken(...args);
  if (reason) refuse(reason);
};

const guestFrom = (body) => {
  const guestName = text(body.guestName) || refuse("Enter the guest's name.", 400);
  return { guestName, phone: text(body.phone, 40), email: text(body.email), specialRequests: text(body.notes, 1000) };
};

const saveStay = async ({ HotelBooking }, stay, changes, session) =>
  HotelBooking.findByIdAndUpdate(stay._id, { $set: changes }, { new: true, session }).lean();

async function openStay({ HotelBooking }, stayId, session) {
  const stay = toObjectId(stayId) ? await HotelBooking.findById(toObjectId(stayId)).session(session).lean() : null;
  if (!stay) refuse("That stay wasn't found. Refresh and try again.", 404);
  if (stay.status === "requested") refuse("Confirm the reservation first.");
  if (stay.status !== "confirmed") refuse("That stay is already finished. Refresh to see it.");
  return stay;
}

/**
 * The stay of whoever has the room. A guest checked in from the inventory app, or sold the room
 * before stays were kept, gets a record here, with what they paid.
 */
async function stayInRoom(models, room, session) {
  if (!["reserved", "occupied"].includes(room.roomStatus)) refuse(`${room.name} is free. Refresh to see it.`);
  if (stayIdOf(room)) return openStay(models, stayIdOf(room), session);

  const booking = room.currentBooking || {};
  const source = String(booking.sourceTransactionId || "");
  const sale = toObjectId(source) ? await models.Transaction.findById(source).select("items createdAt staffName status").session(session).lean() : null;
  const line = (sale?.items || []).find((item) => String(item.productId || item.id) === String(room._id));
  const checkIn = lagosKey(booking.checkInAt || booking.updatedAt || new Date());
  const until = lagosKey(booking.checkOutAt);
  const checkOut = until > checkIn ? until : shiftDay(checkIn, 1);
  const nights = nightsBetween(checkIn, checkOut);
  const rate = toMoney(line?.price ?? room.salePriceIncTax);
  const quantity = Number(line?.qty ?? line?.quantity ?? nights) || nights;
  const [stay] = await models.HotelBooking.create(
    [
      {
        source: "till",
        roomProduct: room._id,
        roomName: room.name,
        guestName: booking.guestName || "Guest",
        phone: booking.guestPhone || "",
        specialRequests: booking.notes || "",
        checkInDate: stayDate(checkIn),
        checkOutDate: stayDate(checkOut),
        nights,
        roomRate: rate,
        totalAmount: toMoney(rate * nights),
        status: "confirmed",
        walkIn: true,
        arrivedAt: room.roomStatus === "occupied" ? booking.checkInAt || new Date() : null,
        ...(source
          ? {
              createdFromSale: `${source}:${room._id}`,
              tillSales: [
                {
                  saleId: source,
                  nights,
                  amount: toMoney(line?.netTotal ?? rate * quantity),
                  at: sale?.createdAt || booking.checkInAt || null,
                  staffName: sale?.staffName || "",
                  onCredit: sale?.status === "credit",
                },
              ],
            }
          : {}),
      },
    ],
    { session }
  );
  await takeRoom(models, stay, room.roomStatus, session, [source]);
  // The room as read above now carries this stay
  Object.assign(room, roomFor(stay, room.roomStatus));
  return stay.toObject();
}

/** A guest who has just walked in, or a room held for one who is on the way or coming later. */
async function takeGuest(models, body, session, arrived) {
  const today = getLagosDayKey();
  const room = await roomOrRefuse(models, body.roomId, session);
  const guest = guestFrom(body);
  const checkIn = arrived ? today : body.checkIn;
  if (!isDayKey(checkIn) || checkIn < today) refuse("Choose an arrival date from today on.", 400);
  if (!isDayKey(body.checkOut) || body.checkOut <= checkIn) refuse("The leaving date must be after the arrival date.", 400);
  if (!arrived && !guest.phone) refuse("Enter a phone number, so the guest can be reached.", 400);
  await freeOrRefuse(models, room, checkIn, body.checkOut, null, session);

  const nights = nightsBetween(checkIn, body.checkOut);
  const rate = toMoney(room.salePriceIncTax);
  const [stay] = await models.HotelBooking.create(
    [
      {
        ...guest,
        source: "till",
        walkIn: arrived,
        roomProduct: room._id,
        roomName: room.name,
        checkInDate: stayDate(checkIn),
        checkOutDate: stayDate(body.checkOut),
        nights,
        roomRate: rate,
        totalAmount: toMoney(rate * nights),
        adults: Math.max(1, whole(body.adults, 1)),
        children: whole(body.children, 0),
        status: "confirmed",
        arrivedAt: arrived ? new Date() : null,
      },
    ],
    { session }
  );
  if (checkIn === today && !(await takeRoom(models, stay, arrived ? "occupied" : "reserved", session))) refuse(`${room.name} has just been taken.`);
  return {
    message: arrived ? `${stay.guestName} is checked in to ${room.name}.` : `${room.name} is reserved for ${stay.guestName}, ${day(checkIn)} to ${day(body.checkOut)}.`,
    stayId: String(stay._id),
  };
}

/** A reserved guest is here. roomId says which room, when none was chosen or it has to be another. */
async function arrive(models, body, session) {
  const today = getLagosDayKey();
  let stay = body.stayId ? await openStay(models, body.stayId, session) : null;
  if (!stay && !body.roomId) refuse("Choose who has arrived.", 400);
  let room = null;
  if (body.roomId || stay?.roomProduct) {
    room = await roomOrRefuse(models, body.roomId || stay.roomProduct, session);
  } else {
    const named = (await findRooms(models)).find((entry) => isFor(stay, entry));
    room = named ? await roomOrRefuse(models, named._id, session) : refuse("Choose a room for this guest first.", 400);
  }
  stay = stay || (await stayInRoom(models, room, session));
  if (stayIdOf(room) === String(stay._id) && room.roomStatus === "occupied") refuse(`${stay.guestName} is already checked in.`);

  const checkIn = stayKey(stay.checkInDate);
  const checkOut = stayKey(stay.checkOutDate);
  if (checkIn > today) refuse(`Their stay starts on ${day(checkIn)}. Change the dates to check them in today.`);
  if (checkOut <= today) refuse("Their leaving date has passed. Change the dates first.");
  await freeOrRefuse(models, room, today, checkOut, stay._id, session);
  // They may have been given another room than the one being held
  await freeRoomsOf(models, stay, session);
  const saved = await saveStay(
    models,
    stay,
    { roomProduct: room._id, roomName: room.name, arrivedAt: new Date(), roomRate: stayMoney(stay, room.salePriceIncTax).rate },
    session
  );
  if (!(await takeRoom(models, saved, "occupied", session))) refuse(`${room.name} has just been taken.`);
  return { message: `${stay.guestName} is checked in to ${room.name}.`, stayId: String(stay._id) };
}

/** The stay an action is about: named, or whoever has the room. */
async function stayFor(models, body, session) {
  if (body.stayId) {
    const stay = await openStay(models, body.stayId, session);
    return { stay, room: stay.roomProduct ? await lockRoom(models, stay.roomProduct, session) : null };
  }
  const room = await roomOrRefuse(models, body.roomId, session);
  return { stay: await stayInRoom(models, room, session), room };
}

async function changeDates(models, body, session) {
  const today = getLagosDayKey();
  const { stay, room } = await stayFor(models, body, session);
  const inside = isInside(stay, room);
  const checkIn = !inside && isDayKey(body.checkIn) ? body.checkIn : stayKey(stay.checkInDate);
  const { checkOut } = body;
  if (!isDayKey(checkOut) || checkOut <= checkIn) refuse("The leaving date must be after the arrival date.", 400);
  if (checkIn < today && checkIn !== stayKey(stay.checkInDate)) refuse("Choose an arrival date from today on.", 400);
  if (checkOut < today) refuse("The leaving date can't be in the past.", 400);
  const nights = nightsBetween(checkIn, checkOut);
  const money = stayMoney(withUnsent(stay, await unsentPayments(models)), room?.salePriceIncTax);
  if (nights < money.paidNights) refuse(`${nightsText(money.paidNights)} are already paid for. Refund the sale first to make the stay shorter.`);
  if (room) await freeOrRefuse(models, room, inside ? today : checkIn, checkOut, stay._id, session);

  const saved = await saveStay(
    models,
    stay,
    {
      checkInDate: stayDate(checkIn),
      checkOutDate: stayDate(checkOut),
      nights,
      roomRate: money.rate,
      totalAmount: toMoney(money.paid + (nights - money.paidNights) * money.rate),
      datesChanged: true,
    },
    session
  );
  // The room is held from the day they are due, and says when they leave
  if (room && checkIn <= today) await takeRoom(models, saved, inside ? "occupied" : "reserved", session);
  else await freeRoomsOf(models, saved, session);
  return { message: `${saved.guestName}: ${day(checkIn)} to ${day(checkOut)}, ${nightsText(nights)}.`, stayId: String(saved._id) };
}

async function moveRoom(models, body, session) {
  const { stay, room: before } = await stayFor(models, { stayId: body.stayId, roomId: body.fromRoomId }, session);
  const inside = isInside(stay, before);
  const room = await roomOrRefuse(models, body.roomId, session);
  if (String(stay.roomProduct) === String(room._id)) refuse(`${stay.guestName} already has ${room.name}.`);
  const today = getLagosDayKey();
  const from = inside ? today : stayKey(stay.checkInDate);
  await freeOrRefuse(models, room, from, stayKey(stay.checkOutDate), stay._id, session);
  await freeRoomsOf(models, stay, session);
  // The rate they agreed to stays
  const saved = await saveStay(models, stay, { roomProduct: room._id, roomName: room.name, roomRate: stayMoney(stay, room.salePriceIncTax).rate, datesChanged: true }, session);
  if (from <= today && !(await takeRoom(models, saved, inside ? "occupied" : "reserved", session))) refuse(`${room.name} has just been taken.`);
  return { message: `${stay.guestName} now has ${room.name}.`, stayId: String(stay._id) };
}

/**
 * The guest leaves: the room is free and the stay is completed. Leaving early means paying only for
 * the nights stayed. Nights not paid for need a manager, and a reason.
 */
async function checkOut(models, body, session, staff) {
  const today = getLagosDayKey();
  const { stay, room } = await stayFor(models, body, session);
  if (!isInside(stay, room)) refuse(`${stay.guestName} hasn't been checked in. Cancel the reservation instead.`);
  const checkIn = stayKey(stay.checkInDate);
  const early = today < stayKey(stay.checkOutDate);
  const money = stayMoney(withUnsent(stay, await unsentPayments(models)), room?.salePriceIncTax);
  const nights = early ? Math.max(1, nightsBetween(checkIn, today)) : money.nights;
  const unpaid = Math.max(0, nights - money.paidNights);
  const reason = text(body.reason, 300);
  if (unpaid > 0 && !(body.leaveUnpaid && staff.isManager && reason)) {
    const amount = `₦${toMoney(unpaid * money.rate).toLocaleString("en-NG")}`;
    const next = staff.isManager ? "Take the payment first, or say why they are leaving without paying." : "Take the payment first, or ask a manager.";
    refuse(`${stay.guestName} still has to pay ${amount} for ${nightsText(unpaid)}. ${next}`, 402, early ? { leavesOn: shiftDay(checkIn, nights) } : {});
  }
  const saved = await saveStay(
    models,
    stay,
    {
      status: "completed",
      completedAt: new Date(),
      nights,
      roomRate: money.rate,
      totalAmount: toMoney(money.paid + unpaid * money.rate),
      ...(early ? { checkOutDate: stayDate(shiftDay(checkIn, nights)) } : {}),
      ...(unpaid ? { unpaidReason: `${reason} (${staff.name})` } : {}),
    },
    session
  );
  await freeRoomsOf(models, stay, session);
  return { message: `${stay.guestName} is checked out. ${room?.name || "The room"} is free.`, email: { kind: "stay", reservation: saved } };
}

/** Confirms or turns down a reservation, or closes a table's. */
async function answer(models, body, session) {
  const { status } = body;
  if (body.kind === "table") {
    if (!["confirmed", "cancelled", "completed"].includes(status)) refuse("Unknown answer.", 400);
    const allowed = { confirmed: ["requested"], cancelled: ["requested", "confirmed"], completed: ["confirmed"] }[status];
    const table = await models.HotelTableReservation.findOneAndUpdate(
      { _id: toObjectId(body.tableId), status: { $in: allowed } },
      { $set: { status, cancelledAt: status === "cancelled" ? new Date() : null } },
      { new: true, session }
    ).lean();
    if (!table) refuse("That reservation has just been changed. Refresh and try again.");
    const done = { confirmed: "is confirmed", cancelled: "is cancelled", completed: "is seated" }[status];
    return { message: `${table.guestName}'s table ${done}.`, email: status === "completed" ? null : { kind: "table", reservation: table } };
  }

  if (!["confirmed", "cancelled"].includes(status)) refuse("Unknown answer.", 400);
  const stay = toObjectId(body.stayId) ? await models.HotelBooking.findById(toObjectId(body.stayId)).session(session).lean() : null;
  if (!stay || !["requested", "confirmed"].includes(stay.status) || stay.status === status) refuse("That reservation has just been changed. Refresh and try again.");

  if (status === "cancelled") {
    if (stay.tillSales?.length) refuse("This stay has been paid for. Refund its sale in ORDERS, then cancel it.");
    const held = stay.roomProduct ? await lockRoom(models, stay.roomProduct, session) : null;
    if (isInside(stay, held)) refuse(`${stay.guestName} is in the room. Check them out instead.`);
    await freeRoomsOf(models, stay, session);
    const saved = await saveStay(models, stay, { status, cancelledAt: new Date() }, session);
    return { message: `${stay.guestName}'s reservation is cancelled.`, email: { kind: "stay", reservation: saved } };
  }

  const today = getLagosDayKey();
  const checkIn = stayKey(stay.checkInDate);
  const until = stayKey(stay.checkOutDate);
  if (until <= today) refuse("Those dates have passed.");
  const found = body.roomId || stay.roomProduct || (await findRooms(models)).find((room) => isFor(stay, room))?._id;
  const room = found ? await roomOrRefuse(models, found, session) : null;
  if (room) await freeOrRefuse(models, room, checkIn, until, stay._id, session);
  const money = stayMoney(stay, room?.salePriceIncTax);
  const saved = await saveStay(
    models,
    stay,
    { status, ...(room ? { roomProduct: room._id, roomName: room.name } : {}), roomRate: money.rate, totalAmount: toMoney(stay.totalAmount || money.rate * money.nights) },
    session
  );
  if (room && checkIn <= today) await takeRoom(models, saved, "reserved", session);
  return { message: `${stay.guestName}'s stay is confirmed${room ? ` in ${room.name}` : ". Choose a room when they arrive"}.`, email: { kind: "stay", reservation: saved } };
}

async function reserveTable(models, body, session) {
  const { guestName, phone, email, specialRequests } = guestFrom(body);
  if (!phone) refuse("Enter a phone number, so the guest can be reached.", 400);
  if (!isDayKey(body.date) || body.date < getLagosDayKey()) refuse("Choose a date from today on.", 400);
  if (!/^\d{2}:\d{2}$/.test(String(body.time || ""))) refuse("Choose a time.", 400);
  const partySize = whole(body.partySize, 0, 500);
  if (partySize < 1) refuse("Enter how many people are coming.", 400);
  await models.HotelTableReservation.create(
    [{ guestName, phone, email, specialRequests, reservationDate: stayDate(body.date), reservationTime: body.time, partySize, areaPreference: text(body.area), status: "confirmed" }],
    { session }
  );
  return { message: `Table for ${partySize} booked for ${guestName}, ${day(body.date)} at ${body.time}.` };
}

/** Fresh figures for a stay about to be paid for, giving it a record when it has none yet. */
async function readStay(models, body, session) {
  const { stay, room } = await stayFor(models, body, session);
  const described = describeStay(withUnsent(stay, await unsentPayments(models)), room?.salePriceIncTax);
  if (!described.roomId) refuse("Choose a room for this guest first.");
  return { message: "", stay: described };
}

const ACTIONS = {
  "check-in": (models, body, session) => takeGuest(models, body, session, true),
  reserve: (models, body, session) => takeGuest(models, body, session, false),
  arrive,
  "change-dates": changeDates,
  move: moveRoom,
  "check-out": checkOut,
  answer,
  "reserve-table": reserveTable,
  stay: readStay,
};

/** Does one thing at the desk. staff: { name, isManager }. */
export async function doAtDesk(models, action, body, staff) {
  const run = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : refuse("Unknown action.", 400);
  return atomically(models, (session) => run(models, body, session, staff));
}
