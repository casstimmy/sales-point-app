/**
 * Bakery batch out on the till (Warehouse only).
 *
 * GET  /api/bakery/batches?locationId=...
 *   Batches still out (any day), batches closed or cancelled today, recent
 *   drivers / customers for quick picking, and whether this staff member may cancel.
 *
 * POST /api/bakery/batches
 *   { locationId, tillId, recipientType: "driver" | "wholesale", customerId?, customerName,
 *     customerPhone, items: [{ productId, qty }], notes, clientRequestId }
 *   Sends a batch out at cost price. The bread leaves stock now.
 *
 * PUT  /api/bakery/batches
 *   { id, action: "close", returns: [{ productId, qtyReturned }] }
 *     The driver / customer is back: returned bread goes back into stock, and what
 *     was sold is saved as a sale at cost (sales channel BAKERY_BATCH, tender
 *     "Bakery batch"). No money is taken at the till, so the sale is not added to
 *     the till's takings.
 *   { id, action: "cancel", reason }   (managers / admins)
 *     Sent by mistake: all of it goes back into stock and nothing is sold.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/src/lib/mongoose";
import { requireSessionStaff } from "@/src/lib/staffSession";
import { sanitizeBody } from "@/src/lib/apiValidation";
import { BakeryBatch } from "@/src/models/Bakery";
import Customer from "@/src/models/Customer";
import { Transaction } from "@/src/models/Transactions";
import {
  BAKERY_SALES_CHANNEL,
  BAKERY_TENDER_NAME,
  BakeryError,
  RECIPIENT_TYPES,
  actorFromStaff,
  applyStockChanges,
  canCancelBatches,
  getBakeryLocation,
  getLagosDayKey,
  inTransaction,
  isDuplicateKey,
  loadBakeryLines,
  newRequestId,
  nextBatchNumber,
  sendBakeryError,
  summarizeBatch,
  syncDerivedQuantities,
  toMoney,
  toQty,
} from "@/src/lib/bakery";

const toObjectId = (value) => {
  const id = String(value || "");
  return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
};

async function loadLocationForTill(locationId) {
  const location = await getBakeryLocation();
  if (!location) throw new BakeryError(400, "There's no Warehouse location set up. Ask an admin.");
  const tillLocationId = toObjectId(locationId);
  if (tillLocationId && String(tillLocationId) !== String(location._id)) {
    throw new BakeryError(403, `Bakery batch out is done at the ${location.name} till.`);
  }
  return location;
}

export default async function handler(req, res) {
  if (!["GET", "POST", "PUT"].includes(req.method)) {
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  try {
    await mongooseConnect();
    const staff = await requireSessionStaff(req, res);
    if (!staff) return undefined;

    if (req.method === "GET") return await listBatches(req, res, staff);
    req.body = sanitizeBody(req.body || {});
    if (req.method === "POST") return await sendOut(req, res, staff);
    const action = String(req.body?.action || "");
    if (action === "close") return await closeBatch(req, res, staff);
    if (action === "cancel") return await cancelBatch(req, res, staff);
    throw new BakeryError(400, "Unknown action.");
  } catch (error) {
    if (isDuplicateKey(error, "dedupeKey")) {
      return res.status(409).json({ success: false, message: "This batch was just closed. Refresh to see it." });
    }
    return sendBakeryError(res, error, "Could not save the batch. Please try again.");
  }
}

async function listBatches(req, res, staff) {
  const location = await loadLocationForTill(req.query.locationId);
  const today = getLagosDayKey();
  const startOfToday = new Date(`${today}T00:00:00.000+01:00`);
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const [outBatches, doneToday, recent] = await Promise.all([
    BakeryBatch.find({ locationId: location._id, status: "out" }).sort({ sentAt: 1 }).limit(300).lean(),
    BakeryBatch.find({
      locationId: location._id,
      $or: [
        { status: "closed", closedAt: { $gte: startOfToday } },
        { status: "cancelled", cancelledAt: { $gte: startOfToday } },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(300)
      .lean(),
    BakeryBatch.find({ locationId: location._id, sentAt: { $gte: since } })
      .sort({ sentAt: -1 })
      .select("recipientType customerId customerName customerPhone")
      .limit(500)
      .lean(),
  ]);

  // Most recent drivers / customers first, one entry per name.
  const seen = new Set();
  const recipients = [];
  for (const batch of recent) {
    const key = String(batch.customerName || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    recipients.push({
      name: batch.customerName,
      phone: batch.customerPhone || "",
      recipientType: batch.recipientType || "driver",
      customerId: batch.customerId ? String(batch.customerId) : null,
    });
    if (recipients.length >= 40) break;
  }

  const closedToday = doneToday.filter((batch) => batch.status === "closed");
  return res.status(200).json({
    success: true,
    location,
    today,
    canCancel: canCancelBatches(staff),
    outBatches,
    doneToday,
    recipients,
    totals: {
      outCount: outBatches.length,
      outValue: toMoney(outBatches.reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)),
      closedCount: closedToday.length,
      soldValue: toMoney(closedToday.reduce((sum, batch) => sum + Number(batch.valueSold || 0), 0)),
      returnedValue: toMoney(closedToday.reduce((sum, batch) => sum + Number(batch.valueReturned || 0), 0)),
    },
  });
}

async function sendOut(req, res, staff) {
  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);
  if (clientRequestId) {
    const existing = await BakeryBatch.findOne({ clientRequestId }).lean();
    if (existing) return res.status(200).json({ success: true, duplicate: true, batch: existing });
  }

  const location = await loadLocationForTill(body.locationId);
  const recipientType = RECIPIENT_TYPES.includes(body.recipientType) ? body.recipientType : "driver";

  // Picked from the customer list: use the saved name and phone. Otherwise typed in.
  let customerId = null;
  let customerName = String(body.customerName || "").trim().slice(0, 120);
  let customerPhone = String(body.customerPhone || "").trim().slice(0, 40);
  if (body.customerId) {
    const customer = toObjectId(body.customerId) ? await Customer.findById(toObjectId(body.customerId)).select("_id name phone").lean() : null;
    if (!customer) throw new BakeryError(400, "That customer was not found. Pick them again or type the name.");
    customerId = customer._id;
    customerName = String(customer.name || customerName).trim().slice(0, 120);
    customerPhone = String(customer.phone || customerPhone).trim().slice(0, 40);
  }
  if (!customerName) {
    throw new BakeryError(400, recipientType === "driver" ? "Enter the driver's name." : "Pick or enter the customer.");
  }

  const { items, error } = await loadBakeryLines(body.items);
  if (error) throw new BakeryError(400, error);

  const dayKey = getLagosDayKey();
  const batchItems = items.map(({ productId, name, category, qty, unitCost }) => ({
    productId,
    name,
    category,
    qtyOut: qty,
    qtyReturned: 0,
    unitCost,
  }));
  const { valueOut } = summarizeBatch(batchItems);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const batchNumber = await nextBatchNumber(dayKey);
      const { batch, deriveIds } = await inTransaction(async (session) => {
        const [created] = await BakeryBatch.create(
          [
            {
              dayKey,
              locationId: location._id,
              locationName: location.name,
              batchNumber,
              recipientType,
              customerId,
              customerName,
              customerPhone,
              items: batchItems,
              status: "out",
              valueOut,
              valueReturned: 0,
              valueSold: 0,
              notes: String(body.notes || "").trim().slice(0, 500),
              sentBy: actorFromStaff(staff),
              sentAt: new Date(),
              sentTillId: toObjectId(body.tillId),
              clientRequestId,
              source: "pos",
            },
          ],
          { session }
        );
        const stock = await applyStockChanges(
          batchItems.map((item) => ({ productId: item.productId, units: -item.qtyOut })),
          { session }
        );
        return { batch: created.toObject(), deriveIds: stock.deriveIds };
      });

      await syncDerivedQuantities(deriveIds);
      return res.status(201).json({ success: true, batch });
    } catch (error) {
      if (clientRequestId && isDuplicateKey(error, "clientRequestId")) {
        const existing = await BakeryBatch.findOne({ clientRequestId }).lean();
        if (existing) return res.status(200).json({ success: true, duplicate: true, batch: existing });
      }
      if (isDuplicateKey(error, "batchNumber")) continue; // another batch took this number; try the next
      throw error;
    }
  }
  throw new BakeryError(409, "Couldn't number the batch. Please try again.");
}

async function loadOpenBatch(id) {
  const batchId = toObjectId(id);
  if (!batchId) throw new BakeryError(400, "Batch not found.");
  const batch = await BakeryBatch.findById(batchId).lean();
  if (!batch) throw new BakeryError(404, "Batch not found.");
  if (batch.status !== "out") {
    throw new BakeryError(409, batch.status === "closed" ? "This batch is already closed." : "This batch was cancelled.");
  }
  return batch;
}

async function closeBatch(req, res, staff) {
  const body = req.body || {};
  const batch = await loadOpenBatch(body.id);
  await loadLocationForTill(body.locationId);

  const returnsByProduct = new Map();
  for (const entry of Array.isArray(body.returns) ? body.returns : []) {
    const qty = toQty(entry?.qtyReturned || 0);
    if (!Number.isFinite(qty) || qty < 0) throw new BakeryError(400, "Returned quantities can't be negative.");
    returnsByProduct.set(String(entry?.productId || ""), qty);
  }

  const items = batch.items.map((item) => {
    const qtyReturned = returnsByProduct.get(String(item.productId)) || 0;
    if (qtyReturned > item.qtyOut) {
      throw new BakeryError(400, `${item.name}: ${qtyReturned} returned but only ${item.qtyOut} went out.`);
    }
    return { ...item, qtyReturned };
  });
  const values = summarizeBatch(items);
  const actor = actorFromStaff(staff);
  const now = new Date();
  // The sale belongs to the day the batch went out, so the bakery day record and
  // the sales reports agree when a batch is closed the next morning.
  const saleDate = batch.dayKey === getLagosDayKey(now) ? now : new Date(`${batch.dayKey}T23:59:59.000+01:00`);
  const soldItems = items
    .map((item) => ({ ...item, sold: toQty(item.qtyOut - item.qtyReturned) }))
    .filter((item) => item.sold > 0);

  const { updated, deriveIds } = await inTransaction(async (session) => {
    const claimed = await BakeryBatch.findOneAndUpdate(
      { _id: batch._id, status: "out" },
      { $set: { status: "closed", items, ...values, closedBy: actor, closedAt: now } },
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "This batch was just closed by someone else.");

    const returns = items.filter((item) => item.qtyReturned > 0);
    const stock = returns.length
      ? await applyStockChanges(returns.map((item) => ({ productId: item.productId, units: item.qtyReturned })), { session })
      : { deriveIds: [] };

    if (soldItems.length) {
      const [sale] = await Transaction.create(
        [
          {
            dedupeKey: `bakery-batch:${batch._id}`,
            salesChannel: BAKERY_SALES_CHANNEL,
            sourceOrderType: "bakery-batch",
            sourceOrderId: batch.batchNumber,
            status: "completed",
            // Stock left when the batch went out, and the returns came back above.
            inventoryUpdated: true,
            tenderType: BAKERY_TENDER_NAME,
            tenderPayments: [{ tenderName: BAKERY_TENDER_NAME, amount: values.valueSold }],
            amountPaid: values.valueSold,
            subtotal: values.valueSold,
            tax: 0,
            total: values.valueSold,
            discount: 0,
            change: 0,
            staff: toObjectId(staff._id),
            staffName: actor.name,
            location: batch.locationName,
            locationId: batch.locationId,
            customerName: batch.customerName,
            customerId: batch.customerId || null,
            customerType: batch.recipientType === "wholesale" ? "Wholesale (bakery batch)" : "Driver (bakery batch)",
            device: "Bakery batch out",
            transactionType: "pos",
            items: soldItems.map((item) => ({
              productId: item.productId,
              name: item.name,
              category: item.category,
              price: item.unitCost,
              salePriceIncTax: item.unitCost,
              quantity: item.sold,
              qty: item.sold,
              discount: 0,
              netTotal: toMoney(item.sold * item.unitCost),
            })),
            completedAt: now,
            createdAt: saleDate,
            updatedAt: now,
          },
        ],
        { session }
      );
      claimed.transactionId = sale._id;
      await claimed.save({ session });
    }

    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, batch: updated });
}

async function cancelBatch(req, res, staff) {
  if (!canCancelBatches(staff)) {
    throw new BakeryError(403, "Only a manager can cancel a batch. Ask a manager.");
  }
  const body = req.body || {};
  const reason = String(body.reason || "").trim().slice(0, 300);
  if (!reason) throw new BakeryError(400, "Say why the batch is being cancelled.");
  const batch = await loadOpenBatch(body.id);
  await loadLocationForTill(body.locationId);

  const { updated, deriveIds } = await inTransaction(async (session) => {
    const claimed = await BakeryBatch.findOneAndUpdate(
      { _id: batch._id, status: "out" },
      {
        $set: {
          status: "cancelled",
          cancelledBy: actorFromStaff(staff),
          cancelledAt: new Date(),
          cancelReason: reason,
          valueReturned: 0,
          valueSold: 0,
        },
      },
      { new: true, session }
    );
    if (!claimed) throw new BakeryError(409, "This batch was just closed or cancelled by someone else.");

    const stock = await applyStockChanges(
      batch.items.map((item) => ({ productId: item.productId, units: item.qtyOut })),
      { session }
    );
    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  });

  await syncDerivedQuantities(deriveIds);
  return res.status(200).json({ success: true, batch: updated });
}
