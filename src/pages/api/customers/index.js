/**
 * API Endpoint: /api/customers
 * 
 * GET: Customers. ?locationId= leaves out the ones who belong to another location.
 * POST: Create new customer, for the location named (locationId), or for every location
 */

import { mongooseConnect } from "@/src/lib/mongoose";
import Customer from "@/src/models/Customer";
import Store from "@/src/models/Store";
import { sanitizeBody } from '@/src/lib/apiValidation';
import { requireSessionStaff } from '@/src/lib/staffSession';
import { normalizeStaffRole } from '@/src/lib/posPermissions';

// Customer types that change prices or allow buying on credit. Only a manager
// or admin may create these (promotions target VIP / BULK_BUYER customers).
const MANAGER_ONLY_TYPES = new Set(["VIP", "BULK_BUYER", "CREDIT"]);
const CUSTOMER_TYPES = new Set(["REGULAR", "VIP", "NEW", "INACTIVE", "BULK_BUYER", "ONLINE", "CREDIT"]);

async function getLocations() {
  const store = await Store.findOne({ "locations.0": { $exists: true } }).select("locations._id locations.name").lean();
  return store?.locations || [];
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    try {
      await mongooseConnect();

      const here = String(req.query.locationId || "");
      const locations = here ? await getLocations() : [];
      // Customers with no location, or one that no longer exists, show everywhere
      const elsewhere = locations.some((location) => String(location._id) === here)
        ? locations.filter((location) => String(location._id) !== here).map((location) => location._id)
        : [];
      const customers = await Customer.find(elsewhere.length ? { locationId: { $nin: elsewhere } } : {}).sort({ createdAt: -1 }).lean();
      
      return res.status(200).json(customers || []);
    } catch (error) {
      console.error("❌ Error fetching customers:", error);
      return res.status(500).json({ 
        success: false, 
        message: "Failed to fetch customers",
        error: error.message 
      });
    }
  } 
  
  if (req.method === "POST") {
    req.body = sanitizeBody(req.body);
    try {
      await mongooseConnect();
      
      const {
        name,
        email,
        phone,
        address,
        type = "REGULAR",
        isCreditCustomer,
        creditLimit,
        creditBalance,
        creditNotes,
        locationId,
      } = req.body;
      
      if (!name) {
        return res.status(400).json({ 
          success: false, 
          message: "Name is required" 
        });
      }

      const requestedType = String(type || "REGULAR").trim().toUpperCase();
      if (!CUSTOMER_TYPES.has(requestedType)) {
        return res.status(400).json({ success: false, message: "Unknown customer type" });
      }

      const creditEnabled = Boolean(isCreditCustomer || requestedType === "CREDIT");
      const finalType = creditEnabled ? "CREDIT" : requestedType;
      const limit = Number(creditLimit || 0);
      const openingBalance = Number(creditBalance || 0);

      const staff = await requireSessionStaff(req, res);
      if (!staff) return;
      const isManager = ["manager", "admin"].includes(normalizeStaffRole(staff.role));

      if (!isManager && (MANAGER_ONLY_TYPES.has(finalType) || limit > 0 || openingBalance !== 0)) {
        return res.status(403).json({
          success: false,
          code: "PERMISSION_DENIED",
          message: "Only a manager can add VIP, bulk buyer or credit customers. Ask a manager.",
        });
      }

      if (creditEnabled && (!Number.isFinite(limit) || limit <= 0)) {
        return res.status(400).json({
          success: false,
          message: "Set a credit limit above zero for a credit customer.",
        });
      }
      if (!Number.isFinite(openingBalance) || openingBalance < 0) {
        return res.status(400).json({ success: false, message: "Credit balance can't be negative." });
      }
      
      const locations = await getLocations();
      const locationOf = (id) => locations.find((location) => String(location._id) === String(id || ""));

      // Check if email already exists
      if (email) {
        const existing = await Customer.findOne({ email });
        if (existing) {
          const place = locationOf(existing.locationId);
          const elsewhere = place && String(place._id) !== String(locationId || "");
          return res.status(400).json({ 
            success: false, 
            message: elsewhere
              ? `${existing.name || "A customer"} at ${place.name} has this email. An admin can make them show at every location in the inventory app.`
              : "Email already exists" 
          });
        }
      }
      
      const customer = new Customer({
        name,
        email: email || undefined,
        phone,
        address,
        type: finalType,
        isCreditCustomer: creditEnabled,
        creditLimit: creditEnabled ? limit : 0,
        creditBalance: openingBalance,
        creditNotes: creditNotes || "",
        locationId: locationOf(locationId)?._id || null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      
      await customer.save();
      
      console.log(`✅ Customer created: ${name} (${phone})`);
      
      return res.status(201).json(customer.toObject());
    } catch (error) {
      console.error("❌ Error creating customer:", error);
      return res.status(500).json({ 
        success: false, 
        message: "Failed to create customer",
        error: error.message 
      });
    }
  }
  
  return res.status(405).json({ message: "Method not allowed" });
}
