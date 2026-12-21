/**
 * Bakery batch out on the till (Warehouse only).
 *
 * Bread goes out only from the baking batches the baker recorded in the inventory admin app
 * (Bakery → Baking batch), to a bakery sales person (staff marked "Bakery" in the admin app's
 * Staff list) or a wholesale customer (from the customer list).
 *
 * GET  /api/bakery/batches?locationId=...
 *   The baking batches of the last week with what is left of each, the bakery sales staff,
 *   recent wholesale customers, batches still out (any day), batches closed or cancelled
 *   today, today's figures, and whether this staff member may cancel.
 *
 * POST /api/bakery/batches
 *   { locationId, tillId, recipientType: "staff" | "wholesale", staffId | customerId,
 *     items: [{ productionId, productId, qty }], notes, clientRequestId }
 *   Sends a batch out at cost price. The bread leaves stock now. A line can't be more than
 *   what is left of its baking batch.
 *
 * PUT  /api/bakery/batches
 *   { id, action: "close", returns: [{ productionId, productId, qtyReturned }] }
 *     They're back: returned bread goes back into stock (and can go out again from its
 *     baking batch), and what was sold is saved as a sale at cost (sales channel
 *     BAKERY_BATCH, tender "Bakery batch"). No money is taken at the till, so the sale is
 *     not added to the till's takings.
 *   { id, action: "cancel", reason }   (managers / admins)
 *     Sent by mistake: all of it goes back into stock and nothing is sold.
 */
import { mongooseConnect } from "@/src/lib/mongoose";
import { requireSessionStaff } from "@/src/lib/staffSession";
import { sanitizeBody } from "@/src/lib/apiValidation";
import { getBakeryModels } from "@/src/lib/bakeryModels";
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
  getProductionUsage,
  inTransaction,
  isDuplicateKey,
  loadRecentProductions,
  newRequestId,
  nextBatchNumber,
  productionLineKey,
  sendBakeryError,
  summarizeBatch,
  syncDerivedQuantities,
  toMoney,
  toObjectId,
  toQty,
} from "@/src/lib/bakery";

async function loadLocationForTill(locationId, models) {
  const location = await getBakeryLocation(models);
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

  let models = null;
  try {
    await mongooseConnect();
    const staff = await requireSessionStaff(req, res);
    if (!staff) return undefined;

    models = await getBakeryModels(res);
    if (!models) return undefined;

    if (req.method === "GET") return await listBatches(req, res, staff, models);
    req.body = sanitizeBody(req.body || {});
    if (req.method === "POST") return await sendOut(req, res, staff, models);
    if (req.body?.action === "close") return await closeBatch(req, res, staff, models);
    if (req.body?.action === "cancel") return await cancelBatch(req, res, staff, models);
    throw new BakeryError(400, "Unknown action.");
  } catch (error) {
    if (isDuplicateKey(error, "dedupeKey")) {
      return res.status(409).json({ success: false, message: "This batch was just closed. Refresh to see it." });
    }
    return sendBakeryError(res, error, "Could not save the batch. Please try again.");
  } finally {
    // Stock changed: the desktop app brings its own copy of the products up to date (no hook on the web)
    if (req.method !== "GET" && res.statusCode < 300) models?.afterChange?.();
  }
}

async function listBatches(req, res, staff, models) {
  const { BakeryBatch, Staff } = models;
  const location = await loadLocationForTill(req.query.locationId, models);
  const today = getLagosDayKey();
  const startOfToday = new Date(`${today}T00:00:00.000+01:00`);
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const [productions, outBatches, doneToday, sentToday, recent, salesStaff] = await Promise.all([
    loadRecentProductions(models, location, { today }),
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
    BakeryBatch.find({ locationId: location._id, dayKey: today, status: { $ne: "cancelled" } })
      .select("items.qtyOut items.unitCost")
      .lean(),
    BakeryBatch.find({ locationId: location._id, recipientType: "wholesale", sentAt: { $gte: since } })
      .sort({ sentAt: -1 })
      .select("customerId customerName customerPhone")
      .limit(500)
      .lean(),
    Staff.find({ bakerySales: true, isActive: { $ne: false } }).select("_id name role").sort({ name: 1 }).lean(),
  ]);

  // Wholesale customers who took bread recently, most recent first
  const seen = new Set();
  const recentCustomers = [];
  for (const batch of recent) {
    const key = String(batch.customerId || batch.customerName || "").toLowerCase();
    if (!batch.customerId || seen.has(key)) continue;
    seen.add(key);
    recentCustomers.push({ customerId: String(batch.customerId), name: batch.customerName, phone: batch.customerPhone || "" });
    if (recentCustomers.length >= 20) break;
  }

  const closedToday = doneToday.filter((batch) => batch.status === "closed");
  const bakedToday = productions.filter((entry) => entry.dayKey === today);
  const sentItems = sentToday.flatMap((batch) => batch.items || []);

  return res.status(200).json({
    success: true,
    location,
    today,
    canCancel: canCancelBatches(staff),
    productions,
    staff: salesStaff.map((member) => ({ _id: String(member._id), name: member.name, role: member.role || "staff" })),
    recentCustomers,
    outBatches,
    doneToday,
    totals: {
      outCount: outBatches.length,
      outValue: toMoney(outBatches.reduce((sum, batch) => sum + Number(batch.valueOut || 0), 0)),
      closedCount: closedToday.length,
      soldValue: toMoney(closedToday.reduce((sum, batch) => sum + Number(batch.valueSold || 0), 0)),
      returnedValue: toMoney(closedToday.reduce((sum, batch) => sum + Number(batch.valueReturned || 0), 0)),
    },
    todayFigures: {
      bakingBatches: bakedToday.length,
      bakedQty: toQty(bakedToday.reduce((sum, entry) => sum + entry.baked, 0)),
      bakedValue: toMoney(bakedToday.reduce((sum, entry) => sum + entry.lines.reduce((total, line) => total + line.baked * line.unitCost, 0), 0)),
      batchesSent: sentToday.length,
      sentQty: toQty(sentItems.reduce((sum, item) => sum + Number(item.qtyOut || 0), 0)),
      sentValue: toMoney(sentItems.reduce((sum, item) => sum + Number(item.qtyOut || 0) * Number(item.unitCost || 0), 0)),
      leftQty: toQty(productions.reduce((sum, entry) => sum + entry.left, 0)),
    },
  });
}

/** The person taking the bread: a bakery sales person, or a customer from the customer list. */
async function resolveRecipient(body, models) {
  const recipientType = RECIPIENT_TYPES.includes(body.recipientType) ? body.recipientType : null;
  if (!recipientType) throw new BakeryError(400, "Choose who is taking it: a bakery sales person or a wholesale customer.");

  if (recipientType === "staff") {
    const staffId = toObjectId(body.staffId);
    const member = staffId ? await models.Staff.findById(staffId).select("_id name isActive bakerySales").lean() : null;
    if (!member || member.isActive === false) throw new BakeryError(400, "Pick the sales person from the list.");
    if (member.bakerySales !== true) {
      throw new BakeryError(400, `${member.name} isn't a bakery sales person. An admin can switch on Bakery for them in Staff.`);
    }
    return { recipientType, staffId: member._id, customerId: null, customerName: String(member.name || "").trim(), customerPhone: "" };
  }

  const customerId = toObjectId(body.customerId);
  // The desktop app may have just added the customer on this computer (LocalCustomer)
  const customer = customerId
    ? (await models.Customer.findById(customerId).select("_id name phone").lean()) ||
      (models.LocalCustomer ? await models.LocalCustomer.findById(customerId).select("_id name phone").lean() : null)
    : null;
  if (!customer) throw new BakeryError(400, "Pick the wholesale customer from the customer list.");
  return {
    recipientType,
    staffId: null,
    customerId: customer._id,
    customerName: String(customer.name || "").trim().slice(0, 120),
    customerPhone: String(customer.phone || "").trim().slice(0, 40),
  };
}

/** Lines → one per baking batch line, quantities added together. */
function readLines(items) {
  const merged = new Map();
  for (const line of Array.isArray(items) ? items : []) {
    const productionId = toObjectId(line?.productionId);
    const productId = toObjectId(line?.productId);
    const qty = toQty(line?.qty);
    if (!productionId || !productId) throw new BakeryError(400, "Every line must come from a baking batch.");
    if (!Number.isFinite(qty) || qty <= 0) throw new BakeryError(400, "Every quantity must be more than zero.");
    const key = productionLineKey(productionId, productId);
    const current = merged.get(key) || { productionId, productId, qty: 0 };
    current.qty = toQty(current.qty + qty);
    merged.set(key, current);
  }
  if (!merged.size) throw new BakeryError(400, "Add at least one item from a baking batch.");
  return [...merged.values()];
}

async function sendOut(req, res, staff, models) {
  const { BakeryBatch, BakeryProduction, Product, Category } = models;
  const body = req.body || {};
  const clientRequestId = newRequestId(body.clientRequestId);
  if (clientRequestId) {
    const existing = await BakeryBatch.findOne({ clientRequestId }).lean();
    if (existing) return res.status(200).json({ success: true, duplicate: true, batch: existing });
  }

  const location = await loadLocationForTill(body.locationId, models);
  const recipient = await resolveRecipient(body, models);
  const lines = readLines(body.items);

  const productionIds = [...new Set(lines.map((line) => String(line.productionId)))];
  const productions = await BakeryProduction.find({ _id: { $in: productionIds } }).lean();
  const productionById = new Map(productions.map((entry) => [String(entry._id), entry]));
  const products = await Product.find({ _id: { $in: lines.map((line) => line.productId) } })
    .select("_id name category costPrice")
    .lean();
  const productById = new Map(products.map((entry) => [String(entry._id), entry]));
  const categoryIds = products.map((entry) => toObjectId(entry.category)).filter(Boolean);
  const categories = categoryIds.length ? await Category.find({ _id: { $in: categoryIds } }).select("_id name").lean() : [];
  const categoryName = new Map(categories.map((entry) => [String(entry._id), String(entry.name || "").trim()]));

  const batchItems = lines.map((line) => {
    const production = productionById.get(String(line.productionId));
    if (!production || production.status === "voided" || String(production.locationId) !== String(location._id)) {
      throw new BakeryError(409, "One of the baking batches is no longer available. Refresh and try again.");
    }
    const baked = (production.items || []).find((item) => String(item.productId) === String(line.productId));
    const product = productById.get(String(line.productId));
    if (!baked || !product) throw new BakeryError(409, `That bread isn't on ${production.batchNumber}. Refresh and try again.`);
    return {
      productId: product._id,
      name: product.name || baked.name,
      category: categoryName.get(String(product.category)) || String(product.category || ""),
      qtyOut: line.qty,
      qtyReturned: 0,
      // At cost: the cost saved with the baking batch, else the product's cost now
      unitCost: toMoney(Number(baked.unitCost) > 0 ? baked.unitCost : product.costPrice),
      productionId: production._id,
      productionNumber: production.batchNumber,
    };
  });
  const { valueOut } = summarizeBatch(batchItems);
  const dayKey = getLagosDayKey();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const batchNumber = await nextBatchNumber(dayKey, models);
      const { batch, deriveIds } = await inTransaction(async (session) => {
        // Taking bread from these baking batches: anyone else doing so at the same moment conflicts
        // here and is retried with the up-to-date figures.
        await BakeryProduction.updateMany({ _id: { $in: productionIds } }, { $inc: { allocationVersion: 1 } }, { session });
        const usage = await getProductionUsage(models, productionIds, { session });
        for (const item of batchItems) {
          const production = productionById.get(String(item.productionId));
          const baked = production.items.find((entry) => String(entry.productId) === String(item.productId));
          const left = toQty(Number(baked.qty || 0) - (usage.get(productionLineKey(item.productionId, item.productId))?.used || 0));
          if (item.qtyOut > left) {
            throw new BakeryError(
              409,
              left > 0
                ? `Only ${left} ${item.name} ${left === 1 ? "is" : "are"} left of ${item.productionNumber}.`
                : `There's no ${item.name} left of ${item.productionNumber}.`
            );
          }
        }

        const [created] = await BakeryBatch.create(
          [
            {
              dayKey,
              locationId: location._id,
              locationName: location.name,
              batchNumber,
              ...recipient,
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
          { session, models }
        );
        return { batch: created.toObject(), deriveIds: stock.deriveIds };
      }, models);

      await syncDerivedQuantities(deriveIds, models);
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

async function loadOpenBatch(id, { BakeryBatch }) {
  const batchId = toObjectId(id);
  if (!batchId) throw new BakeryError(400, "Batch not found.");
  const batch = await BakeryBatch.findById(batchId).lean();
  if (!batch) throw new BakeryError(404, "Batch not found.");
  if (batch.status !== "out") {
    throw new BakeryError(409, batch.status === "closed" ? "This batch is already closed." : "This batch was cancelled.");
  }
  return batch;
}

async function closeBatch(req, res, staff, models) {
  const { BakeryBatch, Transaction } = models;
  const body = req.body || {};
  const batch = await loadOpenBatch(body.id, models);
  await loadLocationForTill(body.locationId, models);

  const returns = new Map();
  for (const entry of Array.isArray(body.returns) ? body.returns : []) {
    const qty = toQty(entry?.qtyReturned || 0);
    if (!Number.isFinite(qty) || qty < 0) throw new BakeryError(400, "Returned quantities can't be negative.");
    returns.set(productionLineKey(entry?.productionId || "", entry?.productId || ""), qty);
  }

  const items = batch.items.map((item) => {
    const qtyReturned = returns.get(productionLineKey(item.productionId || "", item.productId)) || 0;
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

    const back = items.filter((item) => item.qtyReturned > 0);
    const stock = back.length
      ? await applyStockChanges(back.map((item) => ({ productId: item.productId, units: item.qtyReturned })), { session, models })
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
            customerType:
              batch.recipientType === "wholesale"
                ? "Wholesale (bakery batch)"
                : batch.recipientType === "staff"
                  ? "Sales person (bakery batch)"
                  : "Driver (bakery batch)",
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
  }, models);

  await syncDerivedQuantities(deriveIds, models);
  return res.status(200).json({ success: true, batch: updated });
}

async function cancelBatch(req, res, staff, models) {
  const { BakeryBatch } = models;
  if (!canCancelBatches(staff)) {
    throw new BakeryError(403, "Only a manager can cancel a batch. Ask a manager.");
  }
  const body = req.body || {};
  const reason = String(body.reason || "").trim().slice(0, 300);
  if (!reason) throw new BakeryError(400, "Say why the batch is being cancelled.");
  const batch = await loadOpenBatch(body.id, models);
  await loadLocationForTill(body.locationId, models);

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
      { session, models }
    );
    return { updated: claimed.toObject(), deriveIds: stock.deriveIds };
  }, models);

  await syncDerivedQuantities(deriveIds, models);
  return res.status(200).json({ success: true, batch: updated });
}
