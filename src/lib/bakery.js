/**
 * Server helpers for bakery batch out on the till.
 *
 * The rules match the inventory admin app's Bakery page (lib/bakery.js there):
 * the bakery works from the Warehouse, bakery products are the products in the
 * Pastry category (and categories under it), and batches are sold at cost price.
 */
import mongoose from "mongoose";
import Product from "@/src/models/Product";
import Store from "@/src/models/Store";
import { Category } from "@/src/models/Category";
import { BakeryBatch } from "@/src/models/Bakery";
import { deriveChildQty } from "@/src/lib/syncPackQty";
import { normalizeStaffRole } from "@/src/lib/posPermissions";

export const BAKERY_SALES_CHANNEL = "BAKERY_BATCH";
export const BAKERY_TENDER_NAME = "Bakery batch";
export const BAKERY_CATEGORY_LABEL = "Pastry";
export const RECIPIENT_TYPES = ["driver", "wholesale"];

const BAKERY_CATEGORY_NAME = /^\s*pastr(y|ies)\s*$/i;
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

/** Runs work inside a database transaction; returns what the work returns. */
export async function inTransaction(work) {
  const session = await mongoose.startSession();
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

/** Lagos calendar day (UTC+1, no daylight saving) as YYYY-MM-DD. */
export const getLagosDayKey = (date = new Date()) => new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

export const resolveDayKey = (value) => {
  const key = String(value || "").trim();
  return DATE_KEY.test(key) ? key : getLagosDayKey();
};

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
export async function getBakeryLocation() {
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

/** Product.category values of the Pastry category and every category under it. */
export async function getBakeryCategoryValues() {
  const categories = await Category.find({}).select("_id name parent").lean();
  const ids = new Set(categories.filter((category) => BAKERY_CATEGORY_NAME.test(category.name || "")).map((category) => String(category._id)));
  let grew = ids.size > 0;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (category.parent && ids.has(String(category.parent)) && !ids.has(String(category._id))) {
        ids.add(String(category._id));
        grew = true;
      }
    }
  }
  const names = categories.filter((category) => ids.has(String(category._id))).map((category) => String(category.name || ""));
  const namesById = new Map(categories.map((category) => [String(category._id), String(category.name || "").trim()]));
  return {
    found: ids.size > 0,
    values: [...new Set([...ids, ...names, ...names.map((name) => name.trim())].filter(Boolean))],
    namesById,
  };
}

/**
 * Checks product lines and loads name, category and cost price.
 * Lines for the same product are added together. Only Pastry products.
 * Returns { items } or { error }.
 */
export async function loadBakeryLines(lines) {
  const merged = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    const productId = String(line?.productId || "");
    const qty = toQty(line?.qty);
    if (!productId && !qty) continue;
    if (!mongoose.Types.ObjectId.isValid(productId)) return { error: "Pick a product for every line." };
    if (!Number.isFinite(qty) || qty <= 0) return { error: "Every quantity must be more than zero." };
    merged.set(productId, toQty((merged.get(productId) || 0) + qty));
  }
  if (merged.size === 0) return { error: "Add at least one product." };

  const bakery = await getBakeryCategoryValues();
  if (!bakery.found) return { error: `There's no ${BAKERY_CATEGORY_LABEL} category. Ask an admin to add it.` };

  const products = await Product.find({ _id: { $in: [...merged.keys()] } })
    .select("_id name costPrice category isArchived productType")
    .lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));

  const items = [];
  for (const [productId, qty] of merged) {
    const product = byId.get(productId);
    if (!product || product.isArchived) return { error: "One of the products was not found or is archived." };
    if (product.productType === "room" || !bakery.values.includes(String(product.category || ""))) {
      return { error: `${product.name} isn't a ${BAKERY_CATEGORY_LABEL} product.` };
    }
    items.push({
      productId: product._id,
      name: product.name,
      category: bakery.namesById.get(String(product.category)) || String(product.category || ""),
      qty,
      unitCost: toMoney(product.costPrice),
    });
  }
  return { items };
}

/**
 * Changes stock inside the given database transaction.
 * changes: [{ productId, units }] with units signed (+ adds, - removes).
 * A single unit of a pack product changes the parent pack (6 of a 12-pack = 0.5),
 * the same as till sales do. Returns the ids to pass to syncDerivedQuantities()
 * after the transaction commits.
 */
export async function applyStockChanges(changes, { session } = {}) {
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

export async function syncDerivedQuantities(ids = []) {
  for (const id of ids) {
    await deriveChildQty(id);
  }
}

export function summarizeBatch(items) {
  const valueOut = toMoney(items.reduce((sum, item) => sum + Number(item.qtyOut || 0) * Number(item.unitCost || 0), 0));
  const valueReturned = toMoney(items.reduce((sum, item) => sum + Number(item.qtyReturned || 0) * Number(item.unitCost || 0), 0));
  return { valueOut, valueReturned, valueSold: toMoney(valueOut - valueReturned) };
}

/** Next batch number for a day, e.g. BB-20261204-003: one after the highest saved so far. */
export async function nextBatchNumber(dayKey) {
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
