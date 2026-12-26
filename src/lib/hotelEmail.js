/**
 * The email a hotel guest gets when their reservation changes at the till: the same one the inventory
 * app sends (lib/hotelEmailTemplates.js and lib/hotelReservations.js there).
 * Returns "sent", "failed", or "skipped" when there's no address, or no mail is set up on this till.
 */
import nodemailer from "nodemailer";
import { stayKey } from "@/src/lib/hotelStays";

const HOTEL_NAME = "St Michael's Hotel";
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const naira = (value) => `NGN ${Number(value).toLocaleString("en-NG")}`;
const people = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function getTransport() {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;
  if (!user || !pass) return null;
  return nodemailer.createTransport({ service: "gmail", auth: { user, pass } });
}

const WORDS = {
  stay: {
    confirmed: ["Your stay is confirmed", "We have confirmed your stay request. Our team will be ready for your arrival."],
    completed: ["Your stay is marked completed", `Thank you for staying with ${HOTEL_NAME}.`],
    cancelled: ["Your stay was cancelled", "Your stay request has been cancelled by the hotel team. Contact us if you need to reschedule or submit a new request."],
  },
  table: {
    confirmed: ["Your table is confirmed", "We have confirmed your table reservation. Your table has been reserved by the hotel team."],
    cancelled: ["Your reservation was cancelled", "Your table reservation has been cancelled by the hotel team. Contact us if you need to reschedule or submit a new request."],
  },
};

const rowsFor = (kind, entry) =>
  (kind === "stay"
    ? [
        ["Reference", entry._id],
        ["Room", entry.roomName || "Any available room"],
        ["Stay", `${stayKey(entry.checkInDate)} to ${stayKey(entry.checkOutDate)}`],
        ["Guests", `${people(entry.adults, "adult", "adults")}${entry.children ? `, ${people(entry.children, "child", "children")}` : ""}`],
        ["Room rate", entry.roomRate ? naira(entry.roomRate) : ""],
        ["Total amount", entry.totalAmount ? naira(entry.totalAmount) : ""],
        ["Arrival", entry.preferredArrivalTime],
        ["Notes", entry.specialRequests],
      ]
    : [
        ["Reference", entry._id],
        ["Date", stayKey(entry.reservationDate)],
        ["Time", entry.reservationTime],
        ["Party size", entry.partySize],
        ["Area", entry.areaPreference],
        ["Occasion", entry.occasion],
        ["Notes", entry.specialRequests],
      ]
  ).filter(([, value]) => value);

export async function sendReservationEmail({ kind, reservation }, { Store }) {
  const words = WORDS[kind]?.[reservation.status];
  const transport = reservation.email && words ? getTransport() : null;
  if (!transport) return "skipped";

  const [title, message] = words;
  try {
    const store = await Store.findOne({}).select("email storePhone").lean();
    const help = `If you need help, contact us via ${store?.email || process.env.EMAIL_USER} or ${store?.storePhone || "our reservations desk"}.`;
    const rows = rowsFor(kind, reservation);
    const greeting = `Hi ${reservation.guestName || "Guest"},`;
    await transport.sendMail({
      from: `"${HOTEL_NAME}" <${process.env.EMAIL_USER}>`,
      to: reservation.email,
      subject: `${HOTEL_NAME}: ${title.toLowerCase()}`,
      text: `${greeting}\n\n${message}\n\n${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\n${help}`,
      html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f7f0e3;font-family:Segoe UI,Arial,sans-serif;">
        <div style="max-width:640px;margin:0 auto;padding:32px 28px;border-radius:20px;background:#13191d;color:#f5eee2;">
          <p style="margin:0;color:#f6d48a;font-size:13px;font-weight:700;">${escapeHtml(HOTEL_NAME)}</p>
          <h1 style="margin:14px 0 0;color:#fff3df;font-size:30px;line-height:1.15;font-family:Georgia,serif;">${escapeHtml(title)}</h1>
          <p style="margin:18px 0 0;font-size:16px;">${escapeHtml(greeting)}</p>
          <p style="margin:12px 0 0;font-size:15px;line-height:1.7;">${escapeHtml(message)}</p>
          <table role="presentation" width="100%" style="margin-top:20px;border-collapse:collapse;">${rows
            .map(
              ([label, value]) =>
                `<tr><td style="padding:10px 12px;border-top:1px solid #33403f;color:#c9bfae;font-size:13px;width:36%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:10px 12px;border-top:1px solid #33403f;font-size:14px;font-weight:600;">${escapeHtml(value)}</td></tr>`
            )
            .join("")}</table>
          <p style="margin:20px 0 0;font-size:14px;line-height:1.7;">${escapeHtml(help)}</p>
        </div></body></html>`,
    });
    return "sent";
  } catch (error) {
    console.error("Hotel reservation email failed:", error.message);
    return "failed";
  }
}
