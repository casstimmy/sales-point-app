/**
 * Server helpers for bakery batch out on the till.
 *
 * The rules match the inventory admin app's Bakery page (lib/bakery.js there):
 * the bakery works from the Warehouse, bread goes out only from the baking batches the
 * baker recorded there, and batches are sold at cost price.
 *
 * Functions that read or write the database take the models to use (src/lib/bakeryModels.js).
 */
import mongoose from "mongoose";
import { deriveChildQty } from "@/src/lib/syncPackQty";
import { normalizeStaffRole } from "@/src/lib/posPermissions";

export const BAKERY_SALES_CHANNEL = "BAKERY_BATCH";
export const BAKERY_TENDER_NAME = "Bakery batch";
export const RECIPIENT_TYPES = ["staff", "wholesale"];
// Baking batches older than this are not offered for batch out (stale bread goes in as a loss)
export const OPEN_PRODUCTION_DAYS = 7;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export class BakeryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendBakeryError(res, error, fallback) {
  if (error instanceof BakeryError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  console.error(fallback, error);
  return res.status(500).json({ success: false, message: fallback });
}

export const isDuplicateKey = (error, field) =>
  error?.code === 11000 && (!field || Object.prototype.hasOwnProperty.call(error?.keyPattern || {}, field));

/** Runs work inside a database transaction on the models' connection; returns what the work returns. */
export async function inTransaction(work, models) {
  const session = await (models?.connection || mongoose.connection).startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export const toMoney = (value) => {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
};

export const toQty = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 10000) / 10000 : NaN;
};

export const toObjectId = (value) => {
  const id = String(value?._id || value || "");
  return mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : null;
};

/** Lagos calendar day (UTC+1, no daylight saving) as YYYY-MM-DD. */
export const getLagosDayKey = (date = new Date()) => new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

export const resolveDayKey = (value) => {
  const key = String(value || "").trim();
  return DATE_KEY.test(key) ? key : getLagosDayKey();
};

export const shiftDay = (dayKey, days) => new Date(Date.parse(`${dayKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

export const newRequestId = (value) => {
  const id = String(value || "").trim().slice(0, 100);
  return id || undefined;
};

export const actorFromStaff = (staff) => ({ id: String(staff?._id || ""), name: String(staff?.name || "Staff") });

const normalizeToken = (value) => String(value || "").trim().toLowerCase();

/**
 * The bakery works from the Warehouse for now. Found by name ("Warehouse", or a
 * name containing it), then by the location the store website uses.
 */
export async function getBakeryLocation({ Store }) {
  const store = await Store.findOne({ "locations.0": { $exists: true } })
    .select("locations._id locations.name locations.publicSite")
    .lean();
  const locations = store?.locations || [];
  const location =
    locations.find((loc) => normalizeToken(loc.name) === "warehouse") ||
    locations.find((loc) => /warehouse/i.test(loc.name || "")) ||
    locations.find((loc) => loc.publicSite === "store");
  return location ? { _id: location._id, name: location.name } : null;
}

export const productionLineKey = (productionId, productId) => `${String(productionId || "")}:${String(productId)}`;

const emptyUsage = () => ({ sentOut: 0, stillOut: 0, returned: 0, sold: 0, lost: 0, used: 0 });

/**
 * What has been taken from baking batches, per batch line ("productionId:productId"):
 * sentOut, stillOut (on batches not closed), returned / sold (on closed batches),
 * lost (losses against the batch, waiting or approved), and used = stillOut + sold + lost,
 * what can no longer be sent out. Returned bread is back in stock, so it can go out again.
 * Same rules as getProductionUsage() in inventory-admin-app/lib/bakery.js.
 */
export async function getProductionUsage({ BakeryBatch, BakeryLoss }, productionIds, { session } = {}) {
  const ids = [...new Set((productionIds || []).map(String))].map(toObjectId).filter(Boolean);
  const usage = new Map();
  if (!ids.length) return usage;

  const [batches, losses] = await Promise.all([
    BakeryBatch.find({ "items.productionId": { $in: ids }, status: { $ne: "cancelled" } })
      .select("status items.productionId items.productId items.qtyOut items.qtyReturned")
      .session(session || null)
      .lean(),
    BakeryLoss.find({ productionId: { $in: ids }, status: { $in: ["pending", "approved"] } })
      .select("productionId productId qty")
      .session(session || null)
      .lean(),
  ]);

  const wanted = new Set(ids.map(String));
  const entry = (productionId, productId) => {
    const key = productionLineKey(productionId, productId);
    if (!usage.has(key)) usage.set(key, emptyUsage());
    return usage.get(key);
  };
  for (const batch of batches) {
    for (const item of batch.items || []) {
      if (!item.productionId || !wanted.has(String(item.productionId))) continue;
      const row = entry(item.productionId, item.productId);
      const out = Number(item.qtyOut || 0);
      row.sentOut += out;
      if (batch.status === "out") {
        row.stillOut += out;
      } else {
        const back = Number(item.qtyReturned || 0);
        row.returned += back;
        row.sold += out - back;
      }
    }
  }
  for (const loss of losses) entry(loss.productionId, loss.productId).lost += Number(loss.qty || 0);
  for (const row of usage.values()) {
    Object.keys(row).forEach((key) => { row[key] = toQty(row[key]); });
    row.used = toQty(row.stillOut + row.sold + row.lost);
  }
  return usage;
}

/** A baking batch with, per line, what happened to its bread and what is left. */
export function describeProduction(production, usage) {
  const lines = (production.items || []).map((item) => {
    const row = usage.get(productionLineKey(production._id, item.productId)) || emptyUsage();
    const baked = toQty(Number(item.qty || 0));
    return {
      productId: String(item.productId),
      name: item.name,
      unitCost: toMoney(item.unitCost),
      baked,
      sentOut: row.sentOut,
      stillOut: row.stillOut,
      returned: row.returned,
      sold: row.sold,
      lost: row.lost,
      left: toQty(Math.max(0, baked - row.used)),
    };
  });
  return {
    _id: String(production._id),
    batchNumber: production.batchNumber,
    dayKey: production.dayKey,
    createdAt: production.createdAt,
    recordedBy: production.recordedBy?.name || "",
    notes: production.notes || "",
    lines,
    baked: toQty(lines.reduce((sum, line) => sum + line.baked, 0)),
    left: toQty(lines.reduce((sum, line) => sum + line.left, 0)),
  };
}

/**
 * Baking batches of the last OPEN_PRODUCTION_DAYS days at the bakery location, oldest first
 * (older bread goes out first), each with what is left per line.
 */
export async function loadRecentProductions(models, location, { today = getLagosDayKey() } = {}) {
  const productions = await models.BakeryProduction.find({
    locationId: location._id,
    status: { $ne: "voided" },
    dayKey: { $gte: shiftDay(today, -(OPEN_PRODUCTION_DAYS - 1)), $lte: today },
  })
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();
  const usage = await getProductionUsage(models, productions.map((entry) => entry._id));
  return productions.map((entry) => describeProduction(entry, usage));
}

/**
 * Changes stock inside the given database transaction. The bakery works from the Warehouse, which has
 * whatever part of quantity no other location holds (src/lib/locationStock.js).
 * changes: [{ productId, units }] with units signed (+ adds, - removes).
 * A single unit of a pack product changes the parent pack (6 of a 12-pack = 0.5),
 * the same as till sales do. Returns the ids to pass to syncDerivedQuantities()
 * after the transaction commits.
 */
export async function applyStockChanges(changes, { session, models }) {
  const { Product } = models;
  const ids = [...new Set(changes.map((change) => String(change.productId)))];
  const products = await Product.find({ _id: { $in: ids } })
    .select("_id isChildProduct parentProduct packType qtyPerPack")
    .session(session || null)
    .lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));

  const parentIds = products
    .filter((product) => product.isChildProduct && product.parentProduct && product.packType !== "pack")
    .map((product) => String(product.parentProduct));
  const parents = parentIds.length
    ? await Product.find({ _id: { $in: parentIds } }).select("_id qtyPerPack").session(session || null).lean()
    : [];
  const parentById = new Map(parents.map((parent) => [String(parent._id), parent]));

  const increments = new Map();
  const deriveIds = new Set();
  for (const change of changes) {
    const product = byId.get(String(change.productId));
    if (!product) throw new BakeryError(400, "A product on this batch no longer exists.");
    const units = Number(change.units);
    if (!units) continue;

    let targetId = String(product._id);
    let amount = units;
    const parent = product.isChildProduct && product.packType !== "pack" ? parentById.get(String(product.parentProduct)) : null;
    if (parent && Number(parent.qtyPerPack) > 0) {
      targetId = String(parent._id);
      amount = units / Number(parent.qtyPerPack);
      deriveIds.add(targetId);
    } else if (product.packType === "pack" && Number(product.qtyPerPack) > 0) {
      deriveIds.add(targetId);
    }
    increments.set(targetId, (increments.get(targetId) || 0) + amount);
  }

  const operations = [...increments.entries()]
    .map(([productId, amount]) => [productId, toQty(amount)])
    .filter(([, amount]) => amount)
    .map(([productId, amount]) => ({ updateOne: { filter: { _id: productId }, update: { $inc: { quantity: amount } } } }));
  if (operations.length) await Product.bulkWrite(operations, { session: session || undefined });

  return { deriveIds: [...deriveIds] };
}

export async function syncDerivedQuantities(ids = [], { Product }) {
  for (const id of ids) {
    await deriveChildQty(id, { Product });
  }
}

export function summarizeBatch(items) {
  const valueOut = toMoney(items.reduce((sum, item) => sum + Number(item.qtyOut || 0) * Number(item.unitCost || 0), 0));
  const valueReturned = toMoney(items.reduce((sum, item) => sum + Number(item.qtyReturned || 0) * Number(item.unitCost || 0), 0));
  return { valueOut, valueReturned, valueSold: toMoney(valueOut - valueReturned) };
}

/** Next batch-out number for a day, e.g. BB-20261204-003: one after the highest saved so far. */
export async function nextBatchNumber(dayKey, { BakeryBatch }) {
  const prefix = `BB-${dayKey.replace(/-/g, "")}-`;
  const last = await BakeryBatch.findOne({ batchNumber: { $regex: `^${prefix}` } })
    .sort({ batchNumber: -1 })
    .select("batchNumber")
    .lean();
  const lastNumber = last ? Number.parseInt(String(last.batchNumber).slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(lastNumber + 1).padStart(3, "0")}`;
}

/** Managers and admins (or staff allowed to refund) may cancel a batch sent out by mistake. */
export const canCancelBatches = (staff) =>
  ["admin", "manager"].includes(normalizeStaffRole(staff?.role)) || Boolean(staff?.posPermissions?.refundAccess);
