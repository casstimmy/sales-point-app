/**
 * Hotel stays: their dates and money, and what selling a room on a till changes.
 *
 * A stay is one HotelBooking record (src/models/Hotel.js). The room it is in says so on the product
 * (roomStatus, currentBooking), with "hotel-booking:<stay id>" as its source. Functions take the
 * models to use, so the desktop app can run them on the cloud database when a sale reaches it.
 *
 * A flat is a room product that lists the rooms inside it (flatRooms). A guest who takes the flat takes
 * every room in it: they all carry the same stay. One of its rooms can be let on its own, and then the
 * whole flat can't be until that guest leaves.
 */
import { getLagosDayKey, shiftDay, toMoney, toObjectId } from "@/src/lib/bakery";
import { DEFAULT_CHECK_OUT_TIME, getRoomReservationDetails, isClockTime, isRoomProduct, wholeNights } from "@/src/lib/roomReservations";

export const STAY_SOURCE_PREFIX = "hotel-booking:";
const DAY_MS = 86400000;
const TAKEN = ["reserved", "occupied"];
const PAID_STATUSES = ["completed", "credit"];

/* ------------------------------------------------------------------ dates and money */

export const isDayKey = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
export const nightsBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);
/** Stays hold their dates as midnight UTC, as the website saves them. */
export const stayDate = (key) => new Date(`${key}T00:00:00.000Z`);
export const stayKey = (date) => (date ? new Date(date).toISOString().slice(0, 10) : "");
export const lagosKey = (date) => (date && !Number.isNaN(new Date(date).getTime()) ? getLagosDayKey(new Date(date)) : "");
/** When a guest leaving that day has to be out, Lagos time. */
export const leavingTime = (key, time = DEFAULT_CHECK_OUT_TIME) => new Date(`${key}T${time}:00.000+01:00`);

/** The Hotel location, with its check-out time. Same rule as the inventory app (pickScopeLocation "hotel"). */
export async function getHotelLocation({ Store }) {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite locations.checkOutTime")
    .lean();
  const locations = store?.locations || [];
  const named = (location) => String(location.name || "").trim().toLowerCase();
  const location =
    locations.find((entry) => named(entry) === "hotel") ||
    locations.find((entry) => named(entry).includes("hotel")) ||
    locations.find((entry) => entry.publicSite === "hotel");
  if (!location) return null;
  const { checkOutTime } = location;
  return { _id: String(location._id), name: location.name, checkOutTime: isClockTime(checkOutTime) ? checkOutTime : DEFAULT_CHECK_OUT_TIME };
}
export const checkOutTimeOf = async (models) => (await getHotelLocation(models))?.checkOutTime || DEFAULT_CHECK_OUT_TIME;

/**
 * What a stay comes to: its nights and rate, the price (charge), how much of that is settled, the
 * balance (due, in whole naira) and the money taken (paid, less than settled after a discount).
 * owes: something is left to pay, also when the room has no price yet.
 */
export function stayMoney(stay, roomPrice = 0) {
  const nights = Math.max(1, Math.round(Number(stay.nights) || 1));
  const rate = toMoney(Number(stay.roomRate) || Number(stay.totalAmount || 0) / nights || roomPrice);
  const sales = stay.tillSales || [];
  const total = (figure) => toMoney(sales.reduce((sum, sale) => sum + (Number(figure(sale)) || 0), 0));
  const charge = toMoney(nights * rate);
  const settled = total((sale) => sale.value ?? sale.nights * rate);
  const due = Math.max(0, Math.round(charge - settled));
  return { nights, rate, charge, settled, due, owes: rate > 0 ? due > 0 : total((sale) => sale.nights) < nights, paid: total((sale) => sale.amount) };
}

/* ------------------------------------------------------------------ rooms */

export const FREE_ROOM = { roomStatus: "available", quantity: 0, currentBooking: null };
export const sourceOf = (stay) => `${STAY_SOURCE_PREFIX}${stay._id}`;
export const stayIdOf = (room) => {
  const source = String(room?.currentBooking?.sourceTransactionId || "");
  return TAKEN.includes(room?.roomStatus) && source.startsWith(STAY_SOURCE_PREFIX) ? source.slice(STAY_SOURCE_PREFIX.length) : "";
};

/** Whether the guest is in the room, checked in here or in the inventory app. */
export const isInside = (stay, room) => Boolean(stay.arrivedAt) || (room?.roomStatus === "occupied" && stayIdOf(room) === String(stay._id));

/** What a room says about the stay it is taken for. */
const roomFor = (stay, roomStatus, checkOutTime) => ({
  roomStatus,
  quantity: 0,
  currentBooking: {
    guestName: stay.guestName,
    guestPhone: stay.phone || "",
    checkInAt: roomStatus === "occupied" ? stay.arrivedAt || new Date() : stay.checkInDate,
    checkOutAt: leavingTime(stayKey(stay.checkOutDate), checkOutTime),
    notes: stay.specialRequests || "",
    sourceTransactionId: sourceOf(stay),
    sourceTransactionStatus: stay.status,
    updatedAt: new Date(),
  },
});

const LIVE_ROOM = { productType: "room", isArchived: { $ne: true } };
const ROOM_FIELDS = "name salePriceIncTax roomStatus currentBooking flatRooms";
export const isFlat = (room) => Boolean(room?.flatRooms?.length);

/** A room with the rooms inside it when it is a flat (inside), and the flat it is in when it is in one (flat). */
export async function withFlat({ Product }, room, session = null) {
  if (!room) return null;
  const [inside, flat] = isFlat(room)
    ? [await Product.find({ ...LIVE_ROOM, _id: { $in: room.flatRooms } }).select(ROOM_FIELDS).sort({ name: 1 }).session(session).lean(), null]
    : [[], await Product.findOne({ ...LIVE_ROOM, flatRooms: room._id }).select(ROOM_FIELDS).session(session).lean()];
  return { ...room, inside, flat };
}

/**
 * Puts a stay in its room, and in every room inside it when it is a flat. False when someone else has
 * any of them; nothing is changed then. alsoFrom: what the room carries when it was taken for this same
 * guest before the stay had a record.
 */
export async function takeRoom(models, stay, roomStatus, session, alsoFrom = []) {
  const { Product } = models;
  const room = await withFlat(models, await Product.findOne({ ...LIVE_ROOM, _id: stay.roomProduct }).select(ROOM_FIELDS).session(session).lean(), session);
  if (!room) return false;
  const ids = [room, ...room.inside].map((entry) => entry._id);
  const theirs = {
    _id: { $in: ids },
    $or: [{ roomStatus: { $nin: TAKEN } }, { "currentBooking.sourceTransactionId": { $in: [sourceOf(stay), ...alsoFrom] } }],
  };
  if ((await Product.countDocuments(theirs).session(session)) < ids.length) return false;
  await Product.updateMany(theirs, { $set: roomFor(stay, roomStatus, await checkOutTimeOf(models)) }, { session });
  return true;
}

export const freeRoomsOf = ({ Product }, stay, session) =>
  Product.updateMany({ productType: "room", "currentBooking.sourceTransactionId": sourceOf(stay) }, { $set: FREE_ROOM }, { session });

/**
 * Runs work inside a database transaction. Any work on a room starts with lockRoom(), so two tills
 * can't give the same room to two guests: the second waits, then sees the first one's stay.
 */
export async function atomically(models, work) {
  const session = await models.connection.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    // A database on its own (a developer's computer) has no transactions
    if (error?.code === 20 || /Transaction numbers are only allowed/i.test(error?.message || "")) return work(null);
    throw error;
  } finally {
    await session.endSession().catch(() => {});
  }
}

/**
 * The room as it is now, with its flat or the rooms inside it, held until the work is done. A room in a
 * flat holds the flat too, so the flat and one of its rooms can't be given away at the same moment.
 * Null when there's no such room.
 */
export async function lockRoom(models, roomId, session) {
  const { Product } = models;
  const hold = (which) => Product.findOneAndUpdate({ ...LIVE_ROOM, ...which }, { $set: { quantity: 0 } }, { new: true, session }).select(ROOM_FIELDS).lean();
  await hold({ flatRooms: roomId });
  return withFlat(models, await hold({ _id: roomId }), session);
}

/* ------------------------------------------------------------------ what a sale changes */

const roomLines = (items) => (Array.isArray(items) ? items : []).filter((item) => isRoomProduct(item) && toObjectId(item.productId || item.id));
const roomIdOf = (item) => String(item.productId || item.id);
export const hasRooms = (items) => roomLines(items).length > 0;

/** The stay's payments with this sale's put in, once however often it is saved. */
const withPayment = (payment) => [
  { $set: { tillSales: { $concatArrays: [{ $filter: { input: { $ifNull: ["$tillSales", []] }, cond: { $ne: ["$$this.saleId", payment.saleId] } } }, [payment]] }, updatedAt: "$$NOW" } },
];

/** A room on a sale: pays for the stay it names, or for a new one it begins. */
async function settleLine(models, item, sale, session) {
  const { HotelBooking } = models;
  const saleId = String(sale._id);
  const room = await lockRoom(models, roomIdOf(item), session);
  const details = getRoomReservationDetails(item);
  const quantity = Math.max(1, Math.round(Number(item.qty ?? item.quantity) || 1));
  const price = Number(item.price ?? item.salePriceIncTax) || 0;
  const rate = toMoney(details.rate || price);
  const value = toMoney(quantity * price);
  const payment = {
    saleId,
    nights: rate > 0 ? wholeNights(value, rate) : quantity,
    value,
    amount: toMoney(item.netTotal ?? value),
    at: new Date(sale.createdAt || Date.now()),
    staffName: String(sale.staffName || ""),
    onCredit: sale.status === "credit",
  };

  const named = toObjectId(details.bookingId);
  if (named) {
    const paid = await HotelBooking.updateOne({ _id: named }, withPayment(payment), { session });
    if (paid.matchedCount) return String(named);
  }

  const today = getLagosDayKey();
  const checkIn = lagosKey(details.checkInAt) || lagosKey(sale.createdAt) || today;
  const wanted = lagosKey(details.checkOutAt);
  const checkOut = wanted > checkIn ? wanted : shiftDay(checkIn, quantity);
  const nights = nightsBetween(checkIn, checkOut);
  const over = checkOut <= today;
  const createdFromSale = `${saleId}:${roomIdOf(item)}`;
  // Tills that can't take part payments don't send the rate: what they sell is paid in full
  if (!details.rate) Object.assign(payment, { nights, value: toMoney(nights * rate) });
  const fields = {
    roomProduct: toObjectId(roomIdOf(item)),
    roomName: room?.name || item.name || "",
    guestName: details.guestName || String(sale.customerName || "").trim() || "Guest",
    phone: details.guestPhone,
    specialRequests: details.notes,
    adults: details.adults,
    checkInDate: stayDate(checkIn),
    checkOutDate: stayDate(checkOut),
    nights,
    roomRate: rate,
    totalAmount: toMoney(payment.amount + stayMoney({ nights, roomRate: rate, tillSales: [payment] }).due),
  };

  let stay = await HotelBooking.findOne({ createdFromSale }).session(session).lean();
  if (!stay) {
    [stay] = await HotelBooking.create(
      [
        {
          ...fields,
          source: "till",
          walkIn: details.arrived,
          createdFromSale,
          tillSales: [payment],
          status: over ? "completed" : "confirmed",
          completedAt: over ? leavingTime(checkOut, await checkOutTimeOf(models)) : null,
          arrivedAt: details.arrived ? payment.at : null,
        },
      ],
      { session }
    );
  } else {
    await HotelBooking.updateOne({ _id: stay._id }, withPayment(payment), { session });
    // A corrected sale corrects its stay, unless the desk has changed or finished it since
    const reopened = stay.status === "cancelled" && stay.cancelledBySale;
    const onlyThisSale = (stay.tillSales || []).every((entry) => entry.saleId === saleId);
    if (reopened || (stay.status === "confirmed" && !stay.datesChanged && onlyThisSale)) {
      stay = await HotelBooking.findByIdAndUpdate(
        stay._id,
        { $set: { ...fields, status: over ? "completed" : "confirmed", cancelledAt: null, cancelledBySale: false } },
        { new: true, session }
      ).lean();
    }
  }

  // Today's guest gets the room now, unless somebody has it; the desk shows them as arriving then
  const isNow = stayKey(stay.checkInDate) <= today && stayKey(stay.checkOutDate) > today;
  if (stay.status === "confirmed" && isNow && room) {
    await takeRoom(models, stay, isInside(stay, room) ? "occupied" : "reserved", session, [saleId]);
  }
  return String(stay._id);
}

/** Takes a sale off a stay: refunded, or the room was taken off it. A stay the sale began is cancelled. */
async function unsettle(models, stay, saleId, session) {
  const { HotelBooking } = models;
  if (stay.roomProduct) await lockRoom(models, stay.roomProduct, session);
  const after = await HotelBooking.findByIdAndUpdate(stay._id, { $pull: { tillSales: { saleId } } }, { new: true, session }).lean();
  if (!after || after.status !== "confirmed" || !after.createdFromSale.startsWith(`${saleId}:`) || after.tillSales?.length) return;
  await HotelBooking.updateOne({ _id: stay._id }, { $set: { status: "cancelled", cancelledAt: new Date(), cancelledBySale: true } }, { session });
  await freeRoomsOf(models, stay, session);
}

/**
 * Makes the stays and rooms match a sale as it stands now: new, corrected, sold on credit or
 * refunded. Doing it again changes nothing, so a retried sale is safe.
 */
export async function settleSale(models, sale) {
  const saleId = String(sale._id);
  const lines = PAID_STATUSES.includes(sale.status) && sale.subStatus !== "void" ? roomLines(sale.items) : [];
  const settled = new Set();
  for (const item of lines) settled.add(await atomically(models, (session) => settleLine(models, item, sale, session)));

  const paidFor = await models.HotelBooking.find({ "tillSales.saleId": saleId }).select("roomProduct").lean();
  for (const stay of paidFor.filter((entry) => !settled.has(String(entry._id)))) {
    await atomically(models, (session) => unsettle(models, stay, saleId, session));
  }
  // Rooms sold before stays were kept carry the sale itself
  const rooms = new Set(lines.map(roomIdOf));
  const old = await models.Product.find({ productType: "room", "currentBooking.sourceTransactionId": saleId }).select("_id").lean();
  for (const room of old.filter((entry) => !rooms.has(String(entry._id)))) {
    await models.Product.updateOne({ _id: room._id, "currentBooking.sourceTransactionId": saleId }, { $set: FREE_ROOM });
  }
}

/* ------------------------------------------------------------------ the day after */

/**
 * Frees rooms whose leaving day has passed and completes their stays. A guest who is in the room and
 * still owes stays on the desk until someone takes the payment or checks them out. A stay that was
 * paid for but nobody checked in is completed too: the money was taken.
 */
export async function closeFinishedStays(models, now = new Date()) {
  const { Product, HotelBooking } = models;
  const today = getLagosDayKey(now);
  const startOfToday = new Date(`${today}T00:00:00.000+01:00`);
  const [rooms, paidStays] = await Promise.all([
    Product.find({ productType: "room", roomStatus: { $in: TAKEN }, "currentBooking.checkOutAt": { $lt: startOfToday } })
      .select("salePriceIncTax roomStatus currentBooking")
      .lean(),
    HotelBooking.find({ status: "confirmed", arrivedAt: null, "tillSales.0": { $exists: true }, checkOutDate: { $lt: stayDate(today) } }).lean(),
  ]);
  const held = new Set(rooms.map(stayIdOf));
  const over = paidStays.filter((stay) => !held.has(String(stay._id)) && !stayMoney(stay).owes);
  const checkOutTime = over.length ? await checkOutTimeOf(models) : "";
  for (const stay of over) {
    await HotelBooking.updateOne({ _id: stay._id, status: "confirmed" }, { $set: { status: "completed", completedAt: leavingTime(stayKey(stay.checkOutDate), checkOutTime) } });
  }
  let freed = 0;
  for (const room of rooms) {
    const stay = toObjectId(stayIdOf(room)) ? await HotelBooking.findById(stayIdOf(room)).lean() : null;
    const open = stay?.status === "confirmed";
    const paid = open && !stayMoney(stay, room.salePriceIncTax).owes;
    if (open && !paid && room.roomStatus === "occupied") continue;
    const result = await Product.updateOne({ _id: room._id, "currentBooking.updatedAt": room.currentBooking.updatedAt ?? null }, { $set: FREE_ROOM });
    if (!result.modifiedCount) continue;
    freed += 1;
    if (paid) await HotelBooking.updateOne({ _id: stay._id, status: "confirmed" }, { $set: { status: "completed", completedAt: room.currentBooking.checkOutAt } });
  }
  return freed;
}
