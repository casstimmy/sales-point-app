/**
 * The Hotel's front desk (the Rooms category on MENU and the RESERVATIONS tab, Hotel till only).
 *
 * GET  /api/hotel/desk?locationId=...
 *   The rooms with who is in each, what they owe and who is next; guests arriving today; website
 *   requests; and later reservations.
 * GET  /api/hotel/desk?check=<roomId>&from=YYYY-MM-DD&to=YYYY-MM-DD&except=<stayId>
 *   { reason } why the room can't be had for those nights, or "".
 *
 * POST /api/hotel/desk   { locationId, action, ... }   answers with a message and the new board
 *   check-in       roomId, guestName, phone, checkOut, adults, children, notes
 *   reserve        the same, with checkIn
 *   arrive         stayId (roomId to give another room), or roomId of a room being held
 *   change-dates   stayId or roomId, checkIn, checkOut
 *   move           stayId or fromRoomId, roomId
 *   check-out      stayId or roomId; leaveUnpaid and reason for a manager
 *   answer         stayId, status "confirmed" (roomId to choose the room) or "cancelled"
 *   stay           stayId or roomId: the stay as it is now, before taking a payment
 *   check-out-time time "HH:MM", for an admin
 */
import { mongooseConnect } from "@/src/lib/mongoose";
import { sanitizeBody } from "@/src/lib/apiValidation";
import { getHotelModels } from "@/src/lib/hotelModels";
import { HotelError, checkRoom, doAtDesk, loadBoard } from "@/src/lib/hotelDesk";
import { sendStayEmail } from "@/src/lib/hotelEmail";
import { getHotelLocation } from "@/src/lib/hotelStays";
import { normalizeStaffRole } from "@/src/lib/posPermissions";
import { requireSessionStaff } from "@/src/lib/staffSession";

const EMAIL_NOTES = {
  sent: " The guest has been emailed.",
  failed: " The email to the guest failed, so please phone them.",
  skipped: " This till can't send emails, so please phone the guest.",
};

export default async function handler(req, res) {
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ success: false, message: "Method not allowed" });
  try {
    await mongooseConnect();
    const session = await requireSessionStaff(req, res);
    if (!session) return undefined;
    const models = await getHotelModels(res);
    if (!models) return undefined;

    const body = req.method === "POST" ? sanitizeBody(req.body || {}) : req.query;
    const location = await getHotelLocation(models);
    if (!location) throw new HotelError(400, "There's no Hotel location set up. Ask an admin.");
    if (body.locationId && String(body.locationId) !== location._id) throw new HotelError(403, `This is done at the ${location.name} till.`);
    // Who may let a guest leave without paying: the staff who may refund a sale
    const staff = { name: session.name, isManager: Boolean(session.posPermissions?.refundAccess), isAdmin: normalizeStaffRole(session.role) === "admin" };
    const rights = { isManager: staff.isManager, isAdmin: staff.isAdmin };

    if (req.method === "GET" && body.check) {
      const reason = await checkRoom(models, { roomId: body.check, from: body.from, to: body.to, exceptId: body.except });
      return res.status(200).json({ success: true, reason });
    }
    if (req.method === "GET") return res.status(200).json({ success: true, ...rights, ...(await loadBoard(models)) });

    const { message, tellGuest, stay, stayId } = await doAtDesk(models, body.action, body, staff);
    models.afterChange?.();
    const emailNote = tellGuest?.email ? EMAIL_NOTES[await sendStayEmail(tellGuest, models)] : "";
    return res.status(200).json({
      success: true,
      message: `${message}${emailNote}`,
      stay,
      stayId,
      board: { ...rights, ...(await loadBoard(models)) },
    });
  } catch (error) {
    if (error instanceof HotelError) return res.status(error.status).json({ success: false, message: error.message, ...error.details });
    console.error("Hotel desk error:", error);
    return res.status(500).json({ success: false, message: "Something went wrong with the hotel's records. Please try again." });
  }
}
