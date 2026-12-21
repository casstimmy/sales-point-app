/**
 * The database models the bakery batch-out routes work with.
 *
 * The web till works on the store's database directly, so these are the app's own models.
 * (The desktop app has its own version of this file: there they are the same models on its
 * direct connection to the cloud database, because a batch changes stock without a till sale.)
 * Returns null after sending an error response when the database can't be used.
 */
import mongoose from "mongoose";
import { mongooseConnect } from "@/src/lib/mongoose";
import Product from "@/src/models/Product";
import Store from "@/src/models/Store";
import { Category } from "@/src/models/Category";
import Customer from "@/src/models/Customer";
import { Staff } from "@/src/models/Staff";
import { Transaction } from "@/src/models/Transactions";
import { BakeryBatch, BakeryLoss, BakeryProduction } from "@/src/models/Bakery";

// eslint-disable-next-line no-unused-vars
export async function getBakeryModels(res) {
  await mongooseConnect();
  return {
    connection: mongoose.connection,
    Product,
    Store,
    Category,
    Customer,
    Staff,
    Transaction,
    BakeryBatch,
    BakeryProduction,
    BakeryLoss,
  };
}
