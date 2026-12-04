/**
 * GET /api/bakery/products
 *
 * The products for bakery batch out: Pastry products (and categories under it)
 * that aren't archived, with cost price (batches are sold at cost) and stock.
 * The ones sent out in the last 30 days come first.
 */
import { mongooseConnect } from "@/src/lib/mongoose";
import { requireSessionStaff } from "@/src/lib/staffSession";
import Product from "@/src/models/Product";
import { BakeryBatch } from "@/src/models/Bakery";
import { BAKERY_CATEGORY_LABEL, getBakeryCategoryValues, getBakeryLocation, toMoney } from "@/src/lib/bakery";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ success: false, message: "Method not allowed" });

  try {
    await mongooseConnect();
    const staff = await requireSessionStaff(req, res);
    if (!staff) return undefined;

    const [bakery, location] = await Promise.all([getBakeryCategoryValues(), getBakeryLocation()]);
    if (!bakery.found) {
      return res.status(200).json({
        success: true,
        products: [],
        message: `There's no ${BAKERY_CATEGORY_LABEL} category. Ask an admin to add it.`,
      });
    }

    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [products, usedIds] = await Promise.all([
      Product.find({ isArchived: { $ne: true }, productType: { $ne: "room" }, category: { $in: bakery.values } })
        .select("_id name costPrice quantity category")
        .sort({ name: 1 })
        .limit(1000)
        .lean(),
      location ? BakeryBatch.distinct("items.productId", { locationId: location._id, sentAt: { $gte: since } }) : [],
    ]);

    const used = new Set(usedIds.map(String));
    const list = products
      .map((product) => ({
        _id: String(product._id),
        name: product.name,
        costPrice: toMoney(product.costPrice),
        quantity: Number(product.quantity || 0),
        category: bakery.namesById.get(String(product.category)) || String(product.category || ""),
        usual: used.has(String(product._id)),
      }))
      .sort((a, b) => Number(b.usual) - Number(a.usual) || a.name.localeCompare(b.name));

    return res.status(200).json({
      success: true,
      products: list,
      message: list.length ? "" : `No ${BAKERY_CATEGORY_LABEL} products yet. Ask an admin to add them.`,
    });
  } catch (error) {
    console.error("Bakery products error:", error);
    return res.status(500).json({ success: false, message: "Could not load the bakery products." });
  }
}
