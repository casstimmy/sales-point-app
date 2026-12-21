/**
 * Bakery batch out: bread sent out at cost price from the bakery (Warehouse) till to a
 * bakery sales person (staff) or a wholesale customer.
 *
 * Bread can only go out from baking batches the baker recorded in the inventory admin
 * app (Bakery → Baking batch): every line of a batch out says which baking batch it came
 * from, so what was baked can be followed to what was sold.
 *
 * Shares the "bakerybatches", "bakeryproductions" and "bakerylosses" collections with the
 * inventory admin app. Keep these schemas in step with inventory-admin-app/models/Bakery.js.
 *
 * - Sending a batch out takes the bread off stock.
 * - Closing it puts the returned bread back into stock and saves what was sold
 *   (sent out − returned) as a sale at cost price (sales channel BAKERY_BATCH,
 *   tender "Bakery batch"). No money is taken at the till for it.
 * - Cancelling (sent by mistake) puts all of it back into stock.
 */
import mongoose from "mongoose";

const { Schema } = mongoose;

const PersonSchema = new Schema(
  {
    id: { type: String, default: "" },
    name: { type: String, default: "" },
  },
  { _id: false }
);

const BatchItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    category: { type: String, default: "" },
    qtyOut: { type: Number, required: true, min: 0.0001 },
    qtyReturned: { type: Number, default: 0, min: 0 },
    // Batches are sold at cost price, fixed when the batch is sent out.
    unitCost: { type: Number, default: 0 },
    // The baking batch this bread came from (batches sent before this was added have none)
    productionId: { type: Schema.Types.ObjectId, ref: "BakeryProduction", default: null },
    productionNumber: { type: String, default: "" },
  },
  { _id: false }
);

const BakeryBatchSchema = new Schema(
  {
    // Lagos calendar day the batch went out (YYYY-MM-DD)
    dayKey: { type: String, required: true, index: true },
    locationId: { type: Schema.Types.ObjectId, required: true },
    locationName: { type: String, required: true },
    batchNumber: { type: String, required: true, unique: true },
    // "staff" (a bakery sales person), "wholesale" (a wholesale customer), or "driver"
    // (a name typed in, on batches sent before staff were used)
    recipientType: { type: String, enum: ["staff", "wholesale", "driver"], default: "staff" },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
    // Who took it: the staff member's or customer's name
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: "", trim: true },
    items: { type: [BatchItemSchema], default: [] },
    status: { type: String, enum: ["out", "closed", "cancelled"], default: "out", index: true },
    valueOut: { type: Number, default: 0 },
    valueReturned: { type: Number, default: 0 },
    valueSold: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    sentBy: { type: PersonSchema, default: () => ({}) },
    sentAt: { type: Date, default: Date.now },
    sentTillId: { type: Schema.Types.ObjectId, default: null },
    closedBy: { type: PersonSchema, default: () => ({}) },
    closedAt: { type: Date, default: null },
    cancelledBy: { type: PersonSchema, default: () => ({}) },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: "" },
    // The sale saved for the bread that was sold
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },
    clientRequestId: { type: String, default: undefined },
    // Where the batch was recorded: "pos" (till) or "admin"
    source: { type: String, default: "pos" },
  },
  { timestamps: true }
);
BakeryBatchSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });
BakeryBatchSchema.index({ locationId: 1, dayKey: 1 });
BakeryBatchSchema.index({ "items.productionId": 1 });
BakeryBatchSchema.index({ staffId: 1, sentAt: -1 });

/*
 * Baking batches and losses are recorded in the inventory admin app. The till reads them to
 * know what is left to send out, and raises a baking batch's allocationVersion when it takes
 * bread from it (in the same transaction), so two tills can never send out the same bread.
 */
const ProductionItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    qty: { type: Number, required: true, min: 0.0001 },
    unitCost: { type: Number, default: 0 },
  },
  { _id: false }
);

const BakeryProductionSchema = new Schema(
  {
    dayKey: { type: String, required: true, index: true },
    locationId: { type: Schema.Types.ObjectId, required: true },
    locationName: { type: String, required: true },
    batchNumber: { type: String, required: true },
    items: { type: [ProductionItemSchema], default: [] },
    totalCost: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    recordedBy: { type: PersonSchema, default: () => ({}) },
    allocationVersion: { type: Number, default: 0 },
    status: { type: String, enum: ["active", "voided"], default: "active" },
  },
  // The admin app owns these records (corrections history and all); the till never saves one
  { timestamps: true, strict: false, collection: "bakeryproductions" }
);

const BakeryLossSchema = new Schema(
  {
    dayKey: { type: String, required: true },
    locationId: { type: Schema.Types.ObjectId, required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, default: "" },
    qty: { type: Number, required: true },
    status: { type: String, default: "pending" },
    productionId: { type: Schema.Types.ObjectId, ref: "BakeryProduction", default: null },
  },
  { timestamps: true, strict: false, collection: "bakerylosses" }
);

export const BakeryBatch = mongoose.models.BakeryBatch || mongoose.model("BakeryBatch", BakeryBatchSchema);
export const BakeryProduction =
  mongoose.models.BakeryProduction || mongoose.model("BakeryProduction", BakeryProductionSchema);
export const BakeryLoss = mongoose.models.BakeryLoss || mongoose.model("BakeryLoss", BakeryLossSchema);
export default BakeryBatch;
