/**
 * Hotel stays and table reservations, shared with the website and the inventory admin app (the
 * "hotelbookings" and "hoteltablereservations" collections). Keep these schemas in step with
 * inventory-admin-app/models/HotelBooking.js and HotelTableReservation.js.
 *
 * Every stay is one HotelBooking, however it began: reserved on the website, by phone, or a guest who
 * walked in. What the tills took for it is on the stay too (tillSales), so it is never charged twice.
 */
import mongoose from "mongoose";

const { Schema } = mongoose;
const text = { type: String, trim: true, default: "" };
const day = { type: Date, default: null };

const TillSaleSchema = new Schema(
  {
    saleId: { type: String, required: true },
    nights: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    at: { type: Date, default: null },
    staffName: { type: String, default: "" },
    // Sold on the guest's credit account: the money is followed there
    onCredit: { type: Boolean, default: false },
  },
  { _id: false }
);

const HotelBookingSchema = new Schema(
  {
    siteKey: { type: String, default: "hotel" },
    roomProduct: { type: Schema.Types.ObjectId, ref: "Product" },
    roomName: text,
    guestName: { type: String, required: true, trim: true },
    email: { ...text, lowercase: true },
    phone: text,
    // Midnight UTC of the day, as the website saves them
    checkInDate: { type: Date, required: true },
    checkOutDate: { type: Date, required: true },
    roomRate: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, default: 0, min: 0 },
    nights: { type: Number, required: true, min: 1 },
    adults: { type: Number, default: 1, min: 1 },
    children: { type: Number, default: 0, min: 0 },
    preferredArrivalTime: text,
    specialRequests: text,
    status: { type: String, enum: ["requested", "confirmed", "cancelled", "completed"], default: "requested" },
    cancelledAt: day,
    completedAt: day,
    // The sale the inventory app saves when a stay is completed there without being paid at a till
    transactionId: { type: Schema.Types.ObjectId, ref: "Transaction", default: null },

    source: { type: String, enum: ["", "till"], default: "" },
    walkIn: { type: Boolean, default: false },
    arrivedAt: day,
    tillSales: { type: [TillSaleSchema], default: undefined },
    // "<sale id>:<room id>" when selling the room on a till began the stay
    createdFromSale: { type: String, default: "" },
    cancelledBySale: { type: Boolean, default: false },
    // Changed at the desk, so the sale's own dates no longer count
    datesChanged: { type: Boolean, default: false },
    // Why a guest left with nights not paid for, and who allowed it
    unpaidReason: text,
  },
  { timestamps: true, collection: "hotelbookings" }
);

const HotelTableReservationSchema = new Schema(
  {
    siteKey: { type: String, default: "hotel" },
    guestName: { type: String, required: true, trim: true },
    email: { ...text, lowercase: true },
    phone: { type: String, required: true, trim: true },
    reservationDate: { type: Date, required: true },
    reservationTime: { type: String, required: true, trim: true },
    partySize: { type: Number, required: true, min: 1 },
    areaPreference: text,
    occasion: text,
    specialRequests: text,
    status: { type: String, enum: ["requested", "confirmed", "cancelled", "completed"], default: "requested" },
    cancelledAt: day,
  },
  { timestamps: true, collection: "hoteltablereservations" }
);

export const HotelBooking = mongoose.models.HotelBooking || mongoose.model("HotelBooking", HotelBookingSchema);
export const HotelTableReservation =
  mongoose.models.HotelTableReservation || mongoose.model("HotelTableReservation", HotelTableReservationSchema);
