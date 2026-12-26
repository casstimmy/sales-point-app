/**
 * The database models the hotel desk works with.
 *
 * The web till works on the store's database directly, so these are the app's own models.
 * (The desktop app has its own version of this file: hotel stays are kept in the cloud database, so
 * every till, the inventory app and the website see the same rooms.)
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/src/lib/mongoose";
import Product from "@/src/models/Product";
import Store from "@/src/models/Store";
import { Transaction } from "@/src/models/Transactions";
import { HotelBooking, HotelTableReservation } from "@/src/models/Hotel";

/** The models when this till's own database keeps the stays, which it does here. */
export const ownStayModels = () => ({ connection: mongoose.connection, Product, Store, Transaction, HotelBooking, HotelTableReservation });

/** For the desk's routes. Null after sending an error response when the database can't be used. */
// eslint-disable-next-line no-unused-vars
export async function getHotelModels(res) {
  await mongooseConnect();
  return ownStayModels();
}
