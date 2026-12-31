/**
 * The Hotel's front desk on the till: who is in each room, and checking guests in and out, reserving,
 * changing dates and answering website requests. Used by /api/hotel/desk.
 *
 * Money is taken only by selling the room on MENU ("Take payment" puts what is paid now, all of the
 * balance or part of it, in the cart); src/lib/hotelStays.js then puts that sale on the stay.
 */
import { getLagosDayKey, shiftDay, toMoney, toObjectId } from "@/src/lib/bakery";
import {
  atomically,
  closeFinishedStays,
  freeRoomsOf,
  getHotelLocation,
  isDayKey,
  isFlat,
  isInside,
  lagosKey,
  leavingTime,
  lockRoom,
  nightsBetween,
  stayDate,
  stayIdOf,
  stayKey,
  stayMoney,
  takeRoom,
  withFlat,
} from "@/src/lib/hotelStays";
import { isClockTime } from "@/src/lib/roomReservations";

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
const isTaken = (room) => ["reserved", "occupied"].includes(room.roomStatus);
const naira = (value) => `₦${toMoney(value).toLocaleString("en-NG")}`;
const day = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const nightsText = (count) => `${count} ${count === 1 ? "night" : "nights"}`;
const whole = (value, fallback, max = 99) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number >= 0 ? Math.min(max, number) : fallback;
};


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
      const value = nights * (Number(item.price) || 0);
      const amount = Number(item.netTotal ?? value) || 0;
      byStay.set(stayId, [...(byStay.get(stayId) || []), { saleId: String(sale._id), nights, value, amount }]);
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

/** A stay's room: the one it is linked to, else (older website bookings) the one with its name. */
const isFor = (stay, room) =>
  stay.roomProduct ? String(stay.roomProduct) === String(room._id) : String(stay.roomName || "").trim().toLowerCase() === room.name.trim().toLowerCase();

const findRooms = ({ Product }) =>
  Product.find({ productType: "room", isArchived: { $ne: true } })
    .select("name category salePriceIncTax roomStatus currentBooking images flatRooms")
    .sort({ name: 1 })
    .collation({ locale: "en", numericOrdering: true })
    .lean();

export async function loadBoard(models) {
  await closeFinishedStays(models);
  const today = getLagosDayKey();
  const [location, rooms, foundStays, unsent] = await Promise.all([
    getHotelLocation(models),
    findRooms(models),
    models.HotelBooking.find({ status: { $in: ["requested", "confirmed"] }, checkOutDate: { $gte: stayDate(shiftDay(today, -PAST_DAYS_SHOWN)) } })
      .sort({ checkInDate: 1, createdAt: 1 })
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

  const isDue = (stay) => stay.status === "confirmed" && !stay.arrivedAt && stayKey(stay.checkInDate) <= today && stayKey(stay.checkOutDate) > today;
  const byRoomId = new Map(rooms.map((room) => [String(room._id), room]));
  const insideOf = (flat) => (flat.flatRooms || []).map((id) => byRoomId.get(String(id))).filter(Boolean);
  const flatOf = new Map(rooms.flatMap((flat) => insideOf(flat).map((room) => [String(room._id), flat])));
  const named = (room) => ({ _id: String(room._id), name: room.name });
  const holding = new Set(rooms.map(stayIdOf).filter(Boolean));
  const inside = new Set();
  const board = rooms.map((room) => {
    const flat = flatOf.get(String(room._id));
    const taken = isTaken(room);
    const booking = (taken && room.currentBooking) || {};
    // A room booked from today is that guest's, though it isn't marked until somebody sells or fills it
    const stay = taken ? byId.get(stayIdOf(room)) : stays.find((entry) => isDue(entry) && (isFor(entry, room) || (flat && isFor(entry, flat))));
    const status = taken ? room.roomStatus : stay ? "reserved" : "available";
    if (stay && status === "occupied") inside.add(String(stay._id));
    const checkOut = stay ? stayKey(stay.checkOutDate) : lagosKey(booking.checkOutAt);
    // Whoever has the room or its flat next, or a room inside it (its guest today is in takenInside)
    const isNext = (entry) =>
      !holding.has(String(entry._id)) && ([room, flat].some((one) => one && isFor(entry, one)) || (!isDue(entry) && insideOf(room).some((one) => isFor(entry, one))));
    const next = stays.find((entry) => entry !== stay && entry.status === "confirmed" && stayKey(entry.checkOutDate) > today && isNext(entry));
    return {
      isFlat: isFlat(room),
      inside: insideOf(room).map(named),
      // The flat this room is in, and whether its guest has the whole flat
      flat: flat ? named(flat) : null,
      takenWithFlat: Boolean(flat && stay && isFor(stay, flat)),
      _id: String(room._id),
      name: room.name,
      category: room.category || "",
      price: toMoney(room.salePriceIncTax),
      image: room.images?.[0]?.thumb || room.images?.[0]?.full || "",
      status,
      overdue: Boolean(booking.checkOutAt && new Date(booking.checkOutAt) <= new Date()),
      leavingToday: status !== "available" && checkOut === today,
      guest:
        status === "available"
          ? null
          : {
              name: stay?.guestName || booking.guestName || "",
              phone: stay?.phone || booking.guestPhone || "",
              checkIn: stay ? stayKey(stay.checkInDate) : lagosKey(booking.checkInAt),
              checkOut,
              notes: stay?.specialRequests || booking.notes || "",
            },
      // Rooms taken before stays had a record: the till sale's number means it was paid
      stay: stay ? describeStay(stay, room.salePriceIncTax) : null,
      paidBefore: Boolean(taken && !stay && booking.sourceTransactionId),
      next: next ? { _id: String(next._id), guestName: next.guestName, checkIn: stayKey(next.checkInDate), checkOut: stayKey(next.checkOutDate) } : null,
    };
  });

  // The rooms that keep a free flat from being let whole
  const boardById = new Map(board.map((room) => [room._id, room]));
  for (const room of board) room.takenInside = room.status === "available" ? room.inside.filter((one) => boardById.get(one._id).guest).map((one) => one.name) : [];

  const priceOf = (stay) => rooms.find((room) => isFor(stay, room))?.salePriceIncTax || 0;
  const waiting = stays.filter((stay) => !inside.has(String(stay._id))).map((stay) => describeStay(stay, priceOf(stay)));
  return {
    today,
    checkOutTime: location?.checkOutTime,
    rooms: board,
    arrivals: waiting.filter((stay) => stay.status === "confirmed" && stay.checkIn <= today && stay.checkOut > today),
    requests: waiting.filter((stay) => stay.status === "requested"),
    upcoming: waiting.filter((stay) => stay.status === "confirmed" && stay.checkIn > today),
    // Confirmed, but the dates went by without anyone being checked in
    missed: waiting.filter((stay) => stay.status === "confirmed" && stay.checkOut <= today),
  };
}

/* ------------------------------------------------------------------ is the room free */

/**
 * Why a room can't be had for these nights, or "" when it can. A flat needs all its rooms, and a room
 * needs nobody to have its whole flat. room: as lockRoom() or withFlat() gives it.
 */
async function whyTaken(models, room, from, to, exceptId, session) {
  if (to <= from) return "";
  const needed = [room.flat, room, ...room.inside].filter(Boolean);
  const nameOf = (one) => (room.inside.includes(one) ? `${one.name} in ${room.name}` : one.name);
  const stays = await models.HotelBooking.find({
    status: "confirmed",
    checkInDate: { $lt: stayDate(to) },
    checkOutDate: { $gt: stayDate(from) },
    ...(exceptId ? { _id: { $ne: toObjectId(exceptId) } } : {}),
  })
    .select("roomProduct roomName guestName checkInDate checkOutDate")
    .session(session || null)
    .lean();
  for (const one of needed) {
    const clash = stays.find((stay) => isFor(stay, one));
    if (clash) return `${nameOf(one)} is booked for ${clash.guestName} from ${day(stayKey(clash.checkInDate))} to ${day(stayKey(clash.checkOutDate))}.`;
  }

  for (const one of needed) {
    if (!isTaken(one) || (exceptId && stayIdOf(one) === String(exceptId))) continue;
    const booking = one.currentBooking || {};
    const until = lagosKey(booking.checkOutAt);
    const guest = booking.guestName || "A guest";
    // Whoever is in it now still is, whatever their dates say, until they are checked out
    if (from <= getLagosDayKey()) {
      return one.roomStatus === "occupied" ? `${guest} is still in ${nameOf(one)}. Check them out first.` : `${nameOf(one)} is being held for ${guest}.`;
    }
    if (!until || until > from) return `${nameOf(one)} is taken by ${guest}${until ? ` until ${day(until)}` : ""}.`;
  }
  return "";
}

export async function checkRoom(models, { roomId, from, to, exceptId }) {
  if (!toObjectId(roomId) || !isDayKey(from) || !isDayKey(to) || to <= from) refuse("Choose a room and its dates.", 400);
  const room = await models.Product.findOne({ _id: toObjectId(roomId), productType: "room" }).select("name roomStatus currentBooking flatRooms").lean();
  if (!room) refuse("That room wasn't found.", 404);
  return whyTaken(models, await withFlat(models, room), from, to, exceptId);
}

/* ------------------------------------------------------------------ actions */

const roomOrRefuse = async (models, roomId, session) =>
  (toObjectId(roomId) && (await lockRoom(models, toObjectId(roomId), session))) || refuse("That room wasn't found. Refresh and try again.", 404);

const freeOrRefuse = async (...args) => {
  const reason = await whyTaken(...args);
  if (reason) refuse(reason);
};

/** A guest who took a whole flat can't be moved into one room at the flat's price, nor the other way. */
const sameKindOrRefuse = (before, room) => {
  if (!before || isFlat(before) === isFlat(room)) return;
  refuse(isFlat(before) ? `They have the whole of ${before.name}. Choose another flat.` : `${room.name} is a whole flat. Choose a single room.`);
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
  if (!isTaken(room)) refuse(`${room.name} is free. Refresh to see it.`);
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
                  value: toMoney(rate * nights),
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
  Object.assign(room, await lockRoom(models, room._id, session));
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
  if (stay.roomProduct && String(stay.roomProduct) !== String(room._id)) sameKindOrRefuse(await lockRoom(models, stay.roomProduct, session), room);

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
  const stay = await stayInRoom(models, room, session);
  // A room taken with its whole flat: the stay is the flat's
  const theirs = String(stay.roomProduct) === String(room._id) ? room : await lockRoom(models, stay.roomProduct, session);
  return { stay, room: theirs || room };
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
  const settledNights = money.rate > 0 ? Math.ceil((money.settled - 1) / money.rate) : 0;
  if (nights < settledNights) refuse(`${naira(money.settled)} is already paid. Refund the sale first to make the stay shorter than ${nightsText(settledNights)}.`);
  if (room) await freeOrRefuse(models, room, inside ? today : checkIn, checkOut, stay._id, session);

  const saved = await saveStay(
    models,
    stay,
    {
      checkInDate: stayDate(checkIn),
      checkOutDate: stayDate(checkOut),
      nights,
      roomRate: money.rate,
      totalAmount: toMoney(money.paid + Math.max(0, nights * money.rate - money.settled)),
      datesChanged: true,
    },
    session
  );
  // The room is held from the day they are due, and says when they leave
  if (room && checkIn <= today) await takeRoom(models, saved, inside ? "occupied" : "reserved", session);
  else await freeRoomsOf(models, saved, session);
  const longer = checkIn === stayKey(stay.checkInDate) && checkOut > stayKey(stay.checkOutDate);
  const message = longer ? `${saved.guestName} now stays until ${day(checkOut)}, ${nightsText(nights)} in all.` : `${saved.guestName}: ${day(checkIn)} to ${day(checkOut)}, ${nightsText(nights)}.`;
  return { message, stayId: String(saved._id) };
}

async function moveRoom(models, body, session) {
  const { stay, room: before } = await stayFor(models, { stayId: body.stayId, roomId: body.fromRoomId }, session);
  const inside = isInside(stay, before);
  const room = await roomOrRefuse(models, body.roomId, session);
  if (String(stay.roomProduct) === String(room._id)) refuse(`${stay.guestName} already has ${room.name}.`);
  sameKindOrRefuse(before, room);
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
 * the nights stayed. Leaving with a balance not paid needs a manager, and a reason.
 */
async function checkOut(models, body, session, staff) {
  const today = getLagosDayKey();
  const { stay, room } = await stayFor(models, body, session);
  if (!isInside(stay, room)) refuse(`${stay.guestName} hasn't been checked in. Cancel the reservation instead.`);
  const checkIn = stayKey(stay.checkInDate);
  const early = today < stayKey(stay.checkOutDate);
  const withPayments = withUnsent(stay, await unsentPayments(models));
  const money = stayMoney(withPayments, room?.salePriceIncTax);
  const nights = early ? Math.max(1, nightsBetween(checkIn, today)) : money.nights;
  const unpaid = stayMoney({ ...withPayments, nights, roomRate: money.rate });
  const reason = text(body.reason, 300);
  if (unpaid.owes && !(body.leaveUnpaid && staff.isManager && reason)) {
    const next = staff.isManager ? "Take the balance first, or say why they are leaving without paying it." : "Take the balance first, or ask a manager.";
    refuse(`${stay.guestName} still has to pay ${naira(unpaid.due)}. ${next}`, 402, early ? { leavesOn: shiftDay(checkIn, nights) } : {});
  }
  const saved = await saveStay(
    models,
    stay,
    {
      status: "completed",
      completedAt: new Date(),
      nights,
      roomRate: money.rate,
      totalAmount: toMoney(money.paid + unpaid.due),
      ...(early ? { checkOutDate: stayDate(shiftDay(checkIn, nights)) } : {}),
      ...(unpaid.owes ? { unpaidReason: `${reason} (${staff.name})` } : {}),
    },
    session
  );
  await freeRoomsOf(models, stay, session);
  return { message: `${stay.guestName} is checked out. ${room?.name || "The room"} is free.`, tellGuest: saved };
}

/** Confirms or turns down a reservation. */
async function answer(models, body, session) {
  const { status } = body;
  if (!["confirmed", "cancelled"].includes(status)) refuse("Unknown answer.", 400);
  const stay = toObjectId(body.stayId) ? await models.HotelBooking.findById(toObjectId(body.stayId)).session(session).lean() : null;
  if (!stay || !["requested", "confirmed"].includes(stay.status) || stay.status === status) refuse("That reservation has just been changed. Refresh and try again.");

  if (status === "cancelled") {
    if (stay.tillSales?.length) refuse("This stay has been paid for. Refund its sale in ORDERS, then cancel it.");
    const held = stay.roomProduct ? await lockRoom(models, stay.roomProduct, session) : null;
    if (isInside(stay, held)) refuse(`${stay.guestName} is in the room. Check them out instead.`);
    await freeRoomsOf(models, stay, session);
    const saved = await saveStay(models, stay, { status, cancelledAt: new Date() }, session);
    return { message: `${stay.guestName}'s reservation is cancelled.`, tellGuest: saved };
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
  return { message: `${stay.guestName}'s stay is confirmed${room ? ` in ${room.name}` : ". Choose a room when they arrive"}.`, tellGuest: saved };
}

/** Fresh figures for a stay about to be paid for, giving it a record when it has none yet. */
async function readStay(models, body, session) {
  const { stay, room } = await stayFor(models, body, session);
  const described = describeStay(withUnsent(stay, await unsentPayments(models)), room?.salePriceIncTax);
  if (!described.roomId) refuse("Choose a room for this guest first.");
  return { message: "", stay: described };
}

/** Sets the time guests leave by, also for the guests who have rooms now. Admins only. */
async function setCheckOutTime(models, body, session, staff) {
  if (!staff.isAdmin) refuse("Only an admin can change the check-out time.", 403);
  const { time } = body;
  if (!isClockTime(time)) refuse("Choose a time.", 400);
  const { _id } = await getHotelLocation(models);
  await models.Store.updateOne({ "locations._id": toObjectId(_id) }, { $set: { "locations.$.checkOutTime": time } }, { session });
  const taken = await models.Product.find({ productType: "room", roomStatus: { $in: ["reserved", "occupied"] }, "currentBooking.checkOutAt": { $ne: null } })
    .select("currentBooking")
    .session(session)
    .lean();
  for (const { _id: roomId, currentBooking } of taken) {
    await models.Product.updateOne(
      { _id: roomId, "currentBooking.checkOutAt": currentBooking.checkOutAt },
      { $set: { "currentBooking.checkOutAt": leavingTime(lagosKey(currentBooking.checkOutAt), time) } },
      { session }
    );
  }
  return { message: "Check-out time saved." };
}

const ACTIONS = {
  "check-in": (models, body, session) => takeGuest(models, body, session, true),
  reserve: (models, body, session) => takeGuest(models, body, session, false),
  arrive,
  "change-dates": changeDates,
  move: moveRoom,
  "check-out": checkOut,
  answer,
  stay: readStay,
  "check-out-time": setCheckOutTime,
};

/** Does one thing at the desk. staff: { name, isManager, isAdmin }. */
export async function doAtDesk(models, action, body, staff) {
  const run = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : refuse("Unknown action.", 400);
  return atomically(models, (session) => run(models, body, session, staff));
}
