/** The browser's calls to the hotel desk (/api/hotel/desk). */
import { getPendingTransactions } from "./offlineSync";

const offline = () => typeof navigator !== "undefined" && !navigator.onLine;

async function call(url, options) {
  if (offline()) throw new Error("You're offline. Guests and reservations need internet.");
  let response;
  try {
    response = await fetch(url, { ...options, headers: { "Content-Type": "application/json" } });
  } catch {
    throw new Error("Guests and reservations can't be reached. Check the internet connection.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw Object.assign(new Error(data.message || "Something went wrong. Please try again."), { status: response.status, leavesOn: data.leavesOn });
  }
  return data;
}

export const loadDesk = (locationId) => call(`/api/hotel/desk?locationId=${encodeURIComponent(locationId)}`);
export const deskAction = (locationId, action, body = {}) => call("/api/hotel/desk", { method: "POST", body: JSON.stringify({ ...body, locationId, action }) });

/**
 * Why a room can't be had for these nights, or "". When the desk can't be asked (offline, or it takes
 * too long) the sale goes ahead: selling never waits for the internet.
 */
export async function whyRoomIsTaken({ roomId, from, to }) {
  if (offline()) return "";
  try {
    const query = new URLSearchParams({ check: roomId, from, to });
    const data = await call(`/api/hotel/desk?${query}`, { signal: AbortSignal.timeout(5000) });
    return data.reason;
  } catch {
    return "";
  }
}

/** What was already paid on this till in sales still waiting to be sent, by stay: { value, amount }. */
export async function unsentPayments() {
  const byStay = {};
  for (const sale of await getPendingTransactions()) {
    if (!["completed", "credit"].includes(sale.status)) continue;
    for (const item of sale.items || []) {
      const stayId = item.reservationDetails?.bookingId;
      if (!stayId) continue;
      const value = (Number(item.quantity ?? item.qty) || 0) * (Number(item.price) || 0);
      const so = byStay[stayId] || { value: 0, amount: 0 };
      byStay[stayId] = { value: so.value + value, amount: so.amount + (Number(item.netTotal ?? value) || 0) };
    }
  }
  return byStay;
}
