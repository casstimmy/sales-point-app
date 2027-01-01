/**
 * Parent-child product quantity management.
 *
 * RULE: Child qty is ALWAYS derived from parent: child.qty = parent.qty * qtyPerPack.
 * Child qty must NEVER be decremented/incremented directly.
 *
 * updateInventoryForSale(items):
 *   Replaces the naive for-loop in transaction endpoints.
 *   - For normal products: decrement quantity directly
 *   - For child products: redirect decrement to parent, then derive child qty
 *   - For parent products: decrement parent, then derive child qty
 *
 * reverseInventoryForRefund(items):
 *   Reverses a sale (restock). Same logic but increments instead.
 *
 * deriveChildQty(productId):
 *   Recalculates child qty from parent. Use after any non-sale qty change.
 *
 * updateInventoryForSale and reverseInventoryForRefund take { rules, locationId } to say which
 * location's stock moves (src/lib/locationStock.js), and accept { session, Product } so the
 * desktop app's sync can apply a till's stock changes to the cloud database, inside the same MongoDB
 * transaction as the sale (src/lib/sync/cloudApply.js). Without them the app's own Product model is used.
 */

import Product from "@/src/models/Product";
import { isRoomProduct } from "@/src/lib/roomReservations";
import { stockChange } from "@/src/lib/locationStock";

const isChildUnit = (product) =>
  Boolean(product && product.isChildProduct && product.parentProduct && product.packType !== "pack");

async function applyInventoryChange(items, sign, { session = null, Product: ProductModel = Product, rules = null, locationId = null } = {}) {
  if (!items || items.length === 0) return;

  const validItems = items.filter(i => i.productId && Number(i.qty) && !isRoomProduct(i));
  if (validItems.length === 0) return;

  // Pre-fetch all products to know which are children/parents
  const productIds = validItems.map(i => i.productId);
  const products = await ProductModel.find({ _id: { $in: productIds } })
    .select("_id isChildProduct parentProduct packType qtyPerPack productType")
    .session(session)
    .lean();
  const productMap = new Map(products.map(p => [String(p._id), p]));

  // Separate: normal/parent changes vs child-to-parent redirects
  const directChanges = [];             // normal + parent products
  const childToParent = new Map();      // parentId -> total child units

  for (const item of validItems) {
    const product = productMap.get(String(item.productId));
    if (isRoomProduct(product)) continue;

    if (isChildUnit(product)) {
      // CHILD -> DO NOT touch child qty. Redirect to parent.
      const parentId = String(product.parentProduct);
      childToParent.set(parentId, (childToParent.get(parentId) || 0) + Number(item.qty));
    } else {
      directChanges.push(item);
    }
  }

  // 1. Normal/parent products change directly
  for (const item of directChanges) {
    const result = await ProductModel.findByIdAndUpdate(
      item.productId,
      { $inc: stockChange(rules, locationId, sign * Number(item.qty)) },
      { new: true, session }
    );
    if (result) {
      console.log(`✅ ${item.name || item.productId}: ${sign < 0 ? "sold" : "restocked"} ${item.qty}, now ${result.quantity}`);
    }
  }

  // 2. Parents change for child units (units converted to packs)
  for (const [parentId, totalUnits] of childToParent.entries()) {
    const parent = await ProductModel.findById(parentId).select("qtyPerPack").session(session).lean();
    if (parent && parent.qtyPerPack > 0) {
      const packs = totalUnits / parent.qtyPerPack;
      const updated = await ProductModel.findByIdAndUpdate(
        parentId,
        { $inc: stockChange(rules, locationId, sign * packs) },
        { new: true, session }
      );
      console.log(`📦 Parent ${parentId}: ${sign < 0 ? "-" : "+"}${packs} packs (${totalUnits} units), now ${updated?.quantity}`);
    }
  }

  // 3. Derive child qty for ALL affected parents
  const affectedParentIds = new Set([
    ...childToParent.keys(),
    ...directChanges
      .filter(item => {
        const p = productMap.get(String(item.productId));
        return p && p.packType === "pack" && p.qtyPerPack > 0;
      })
      .map(item => String(item.productId)),
  ]);

  for (const parentId of affectedParentIds) {
    const parent = await ProductModel.findById(parentId).select("quantity qtyPerPack").session(session).lean();
    if (!parent || !parent.qtyPerPack) continue;

    const child = await ProductModel.findOne({
      parentProduct: parentId,
      isChildProduct: true,
      packType: { $ne: "pack" },
    }).select("_id").session(session).lean();

    if (child) {
      const newChildQty = parent.quantity * parent.qtyPerPack;
      await ProductModel.findByIdAndUpdate(child._id, { $set: { quantity: newChildQty } }, { session });
      console.log(`🔗 Child ${child._id} qty derived = ${parent.quantity} × ${parent.qtyPerPack} = ${newChildQty}`);
    }
  }
}

/**
 * Smart inventory update for a sale. Replaces the old for-loop + syncParentChildQty pattern.
 * items = [{ productId, qty, name? }]
 */
export async function updateInventoryForSale(items, options) {
  await applyInventoryChange(items, -1, options);
}

/**
 * Reverse inventory for a refund/restock.
 * items = [{ productId, qty }]
 */
export async function reverseInventoryForRefund(items, options) {
  await applyInventoryChange(items, 1, options);
}

/**
 * Derive child qty from parent after any direct parent qty change.
 * Works if you pass either a parent ID or a child ID.
 * Optional { Product } for another connection (the desktop app's bakery works on the cloud database).
 */
export async function deriveChildQty(productId, { Product: ProductModel = Product } = {}) {
  try {
    const product = await ProductModel.findById(productId)
      .select("isChildProduct parentProduct packType qtyPerPack quantity")
      .lean();
    if (!product) return;

    if (isChildUnit(product)) {
      const parent = await ProductModel.findById(product.parentProduct)
        .select("quantity qtyPerPack")
        .lean();
      if (parent && parent.qtyPerPack > 0) {
        const newChildQty = parent.quantity * parent.qtyPerPack;
        await ProductModel.findByIdAndUpdate(productId, { $set: { quantity: newChildQty } });
      }
    } else if (product.packType === "pack" && product.qtyPerPack > 0) {
      const child = await ProductModel.findOne({
        parentProduct: productId,
        isChildProduct: true,
        packType: { $ne: "pack" },
      }).select("_id").lean();
      if (child) {
        const newChildQty = product.quantity * product.qtyPerPack;
        await ProductModel.findByIdAndUpdate(child._id, { $set: { quantity: newChildQty } });
      }
    }
  } catch (err) {
    console.warn("⚠️ deriveChildQty error:", err.message);
  }
}
