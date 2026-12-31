/**
 * What a sale does to the hotel's rooms on this till's own database.
 *
 * On the web till the stays are kept here, so the sale is put on them (src/lib/hotelStays.js). The
 * desktop app's own database only marks the room as taken, so it isn't sold twice; the stay is
 * recorded in the cloud when the sale syncs (src/lib/sync/cloudApply.js).
 */
import Product from '@/src/models/Product';
import Store from '@/src/models/Store';
import { getLagosDayKey } from '@/src/lib/bakery';
import { ownStayModels } from '@/src/lib/hotelModels';
import { FREE_ROOM, STAY_SOURCE_PREFIX, checkOutTimeOf, closeFinishedStays, hasRooms, leavingTime, settleSale } from '@/src/lib/hotelStays';
import { ROOM_PRODUCT_TYPE, ROOM_STATUSES, getRoomReservationDetails, isRoomProduct } from '@/src/lib/roomReservations';

const TAKEN = [ROOM_STATUSES.RESERVED, ROOM_STATUSES.OCCUPIED];

async function markRoomsHere(sale) {
  const saleId = String(sale._id);
  const counts = ['completed', 'credit'].includes(sale.status) && sale.subStatus !== 'void';
  const today = getLagosDayKey();
  const rooms = counts ? sale.items.filter(isRoomProduct) : [];
  const checkOutTime = rooms.length ? await checkOutTimeOf({ Store }) : '';
  const taken = [];
  for (const item of rooms) {
    const details = getRoomReservationDetails(item);
    const from = details.checkInAt ? getLagosDayKey(new Date(details.checkInAt)) : today;
    const until = details.checkOutAt ? getLagosDayKey(new Date(details.checkOutAt)) : '';
    // A payment for a stay the desk already has, or for other days, changes nothing about the room now
    if (details.bookingId || from > today || until <= today) continue;
    // A flat takes the rooms inside it with it
    const roomId = String(item.productId || item.id);
    const flat = await Product.findOne({ _id: roomId }).select('flatRooms').lean();
    const group = [roomId, ...(flat?.flatRooms || []).map(String)];
    if (await Product.exists({ _id: { $in: group }, roomStatus: { $in: TAKEN }, 'currentBooking.sourceTransactionId': { $ne: saleId } })) continue;
    taken.push(...group);
    await Product.updateMany(
      { _id: { $in: group } },
      {
        $set: {
          roomStatus: details.arrived ? ROOM_STATUSES.OCCUPIED : ROOM_STATUSES.RESERVED,
          quantity: 0,
          currentBooking: {
            guestName: details.guestName,
            guestPhone: details.guestPhone,
            checkInAt: new Date(details.checkInAt || Date.now()),
            checkOutAt: leavingTime(until, checkOutTime),
            notes: details.notes,
            sourceTransactionId: saleId,
            sourceTransactionStatus: String(sale.status),
            updatedAt: new Date(),
          },
        },
      }
    );
  }
  await Product.updateMany({ productType: ROOM_PRODUCT_TYPE, _id: { $nin: taken }, 'currentBooking.sourceTransactionId': saleId }, { $set: FREE_ROOM });
}

// Sale lines keep fields the model doesn't list (a room's guest and dates), which only show on a plain copy
const plain = (document) => (typeof document?.toObject === 'function' ? document.toObject() : document);

/**
 * Makes the rooms match a sale as it stands now: new, corrected, on credit or refunded. Safe to do
 * again. otherItems: what the sale had before, so a room taken off it is freed.
 */
export async function settleRooms(document, otherItems = [], models = ownStayModels()) {
  const sale = plain(document);
  if (!hasRooms(sale.items) && !hasRooms(otherItems.map(plain))) return;
  await (models ? settleSale(models, sale) : markRoomsHere(sale));
}

/** Frees rooms the day after the guest was due to leave. */
export async function releaseExpiredRoomBookings() {
  const models = ownStayModels();
  if (models) return closeFinishedStays(models);
  // Stays the desk knows are finished in the cloud, and come back with the products
  const result = await Product.updateMany(
    {
      productType: ROOM_PRODUCT_TYPE,
      roomStatus: { $in: TAKEN },
      'currentBooking.checkOutAt': { $lt: new Date(`${getLagosDayKey()}T00:00:00.000+01:00`) },
      'currentBooking.sourceTransactionId': { $not: new RegExp(`^${STAY_SOURCE_PREFIX}`) },
    },
    { $set: FREE_ROOM }
  );
  return result.modifiedCount;
}
