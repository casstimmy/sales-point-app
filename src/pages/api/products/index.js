/**
 * API Endpoint: GET /api/products
 * 
 * Fetches all products from database with optional filtering
 * Query params:
 * - category: Filter by category ObjectId
 * - search: Search by product name
 * - locationId: Filter by store location ID (resolves name from Store)
 *
 * quantity and salePriceIncTax are those of the location asked for. `places` has them for every
 * location: a till keeps its products offline, and staff of another location may use it next.
 */

import { mongooseConnect } from "@/src/lib/mongoose";
import Product from "@/src/models/Product";
import Store from "@/src/models/Store";
import { releaseExpiredRoomBookings } from "@/src/lib/roomAvailability";
import { atLocation, isUnitOfPack, placesOf, stockRulesOf } from "@/src/lib/locationStock";

const normalizeLocationToken = (value) => String(value || "").trim().toLowerCase();
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Safety cap on what one request returns. Applied after the location filter so a
// large catalogue never hides products that belong to this till's location.
const MAX_PRODUCTS = 5000;

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  try {
    await mongooseConnect();

    const { category, search, locationId } = req.query;
    await releaseExpiredRoomBookings();
    
    // Archived products are retired in the admin app and must not be sold at the till.
    let query = { isArchived: { $ne: true } };

    // Filter by category if provided
    if (category) {
      query.category = category;
    }

    // Search by product name if provided
    if (search) {
      query.name = { $regex: escapeRegex(String(search).slice(0, 100)), $options: "i" };
    }

    const rules = stockRulesOf(await Store.findOne({ "locations.0": { $exists: true } }).select("locations separateStock").lean());

    let products = await Product.find(query)
      .select("_id name category salePriceIncTax hotelPrice quantity stockByLocation images description locations isChildProduct parentProduct packType qtyPerPack childSalePrice productType roomStatus currentBooking flatRooms")
      .lean();

    // Filter by location in JavaScript (more reliable than $or with mixed data)
    // POS should only show products explicitly assigned to the active location.
    if (locationId && products.length > 0) {
      const locationName = rules.locations.find((loc) => loc._id === String(locationId))?.name || null;

      const locationTokens = new Set([
        normalizeLocationToken(locationId),
        normalizeLocationToken(locationName),
      ].filter(Boolean));

      products = products.filter((product) => {
        if (!Array.isArray(product.locations) || product.locations.length === 0) {
          return false;
        }

        return product.locations.some((locationEntry) => {
          if (locationEntry && typeof locationEntry === "object") {
            return [locationEntry._id, locationEntry.id, locationEntry.name, locationEntry.code].some((candidate) => {
              const token = normalizeLocationToken(candidate);
              return token && locationTokens.has(token);
            });
          }

          const token = normalizeLocationToken(locationEntry);
          return token && locationTokens.has(token);
        });
      });

      console.log(`📍 Location filter: "${locationName || locationId}" | ${products.length} products after filter`);
    }

    // Derive child product quantities from their parent
    // Child qty = parent.qty × qtyPerPack (always computed, never stored independently)
    const childProducts = products.filter((p) => p.isChildProduct && p.parentProduct);
    const parentMap = new Map();
    if (childProducts.length > 0) {
      // Collect all parent IDs needed
      const parentIds = [...new Set(childProducts.map((p) => String(p.parentProduct)))];
      const parents = await Product.find({ _id: { $in: parentIds } })
        .select("_id quantity stockByLocation qtyPerPack")
        .lean();
      for (const parent of parents) parentMap.set(String(parent._id), parent);

      for (const child of childProducts) {
        const parent = parentMap.get(String(child.parentProduct));
        if (parent && parent.qtyPerPack > 0) {
          child.quantity = parent.quantity * parent.qtyPerPack;
        }
      }
    }

    // A flat can't be let whole while somebody has one of its rooms: says which ones are taken
    const flats = products.filter((p) => p.flatRooms?.length);
    if (flats.length > 0) {
      const takenRooms = await Product.find({ _id: { $in: flats.flatMap((p) => p.flatRooms) }, isArchived: { $ne: true }, roomStatus: { $in: ["reserved", "occupied"] } })
        .select("name")
        .lean();
      for (const flat of flats) {
        flat.takenInside = takenRooms.filter((room) => flat.flatRooms.some((id) => String(id) === String(room._id))).map((room) => room.name);
      }
    }

    if (products.length > MAX_PRODUCTS) {
      products = products.slice(0, MAX_PRODUCTS);
    }

    // This list is open to anyone who can reach the till, so it never says who is in a room
    products = products.map(({ currentBooking, ...product }) =>
      currentBooking ? { ...product, currentBooking: { checkInAt: currentBooking.checkInAt, checkOutAt: currentBooking.checkOutAt } } : product
    );

    products = products.map((whole) => {
      const { stockByLocation, hotelPrice, ...product } = whole;
      const parent = isUnitOfPack(whole) ? parentMap.get(String(whole.parentProduct)) : null;
      return atLocation({ ...product, places: placesOf(whole, parent, rules) }, locationId);
    });

    return res.status(200).json({
      success: true,
      count: products.length,
      data: products,
    });
  } catch (err) {
    console.error("❌ Products API Error:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch products",
      error: err.message,
    });
  }
}
