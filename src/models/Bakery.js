/**
 * Bakery batch out: bread sent out at cost price to a driver or a wholesale
 * customer from the bakery (Warehouse) till.
 *
 * Shares the "bakerybatches" collection with the inventory admin app, whose Bakery
 * page reads these batches. Keep this schema in step with
 * inventory-admin-app/models/Bakery.js (BakeryBatchSchema).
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
    // "driver" or "wholesale" (a wholesale customer)
    recipientType: { type: String, enum: ["driver", "wholesale"], default: "driver" },
    // Set when the recipient was picked from the customer list
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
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

export const BakeryBatch = mongoose.models.BakeryBatch || mongoose.model("BakeryBatch", BakeryBatchSchema);
export default BakeryBatch;
