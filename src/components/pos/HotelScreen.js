/**
 * HOTEL tab (Hotel till only): the front desk.
 *
 * - Rooms: who is in each room, what they owe and who is next. Tap a room to check a guest in or out,
 *   take a payment, change dates or move them.
 * - Reservations: guests arriving today, website requests to answer, and later stays.
 * - Tables: table reservations.
 *
 * Payment is an ordinary sale: "Take payment" puts the nights still to pay in the cart and opens MENU.
 * Needs a connection, because every till, the inventory app and the website share the same rooms.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBed, faCalendarPlus, faRotate, faTriangleExclamation, faUtensils, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCart } from "../../context/CartContext";
import { useStaff } from "../../context/StaffContext";
import { addDays, nightsFrom, nightsText, shortDay, todayKey } from "../../lib/dayKeys";
import { deskAction, loadDesk, unsentNights } from "../../lib/hotelDeskClient";
import { ROOM_PRODUCT_TYPE, ROOM_STATUSES, toReservationDetails } from "../../lib/roomReservations";
import { showConfirm } from "../common/ConfirmDialog";
import Stepper from "../common/Stepper";
import { showToast } from "../common/Toast";
import { DateField, Field, PhoneField, TextField, showPhone } from "../common/TouchFields";
import RoomReservationModal, { NightsFields } from "./RoomReservationModal";

const REFRESH_MS = 60000;
const naira = (value) => `₦${Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const people = (count) => `${count} ${count === 1 ? "person" : "people"}`;

const STATES = {
  available: { label: "Free", tile: "border-emerald-300 bg-white", badge: "bg-emerald-100 text-emerald-900" },
  reserved: { label: "Held", tile: "border-amber-400 bg-amber-50", badge: "bg-amber-200 text-amber-950" },
  occupied: { label: "In use", tile: "border-cyan-500 bg-cyan-50", badge: "bg-cyan-700 text-white" },
  overdue: { label: "Late to leave", tile: "border-red-500 bg-red-50", badge: "bg-red-600 text-white" },
};
const stateOf = (room) => STATES[room.status === "occupied" && room.overdue ? "overdue" : room.status];

/** What a stay still owes, less what this till has taken but not sent yet. */
function withUnsent(stay, unsent) {
  const sent = unsent[stay._id] || 0;
  if (!sent) return stay;
  const dueNights = Math.max(0, stay.dueNights - sent);
  return { ...stay, paidNights: stay.nights - dueNights, dueNights, due: dueNights * stay.rate };
}

const buttonClass = {
  main: "bg-cyan-600 text-white hover:bg-cyan-700",
  pay: "bg-green-600 text-white hover:bg-green-700",
  plain: "border border-gray-300 bg-white text-gray-800 hover:bg-gray-50",
  danger: "border border-red-300 bg-white text-red-700 hover:bg-red-50",
};
const Button = ({ look = "plain", className = "", ...props }) => (
  <button type="button" className={`rounded-lg px-4 py-2.5 text-base font-semibold active:scale-[0.98] disabled:opacity-50 ${buttonClass[look]} ${className}`} {...props} />
);

function Sheet({ title, subtitle, onClose, children }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()} className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-xl font-bold text-gray-900">{title}</h3>
            {subtitle && <p className="text-sm text-gray-600">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-700">
            <FontAwesomeIcon icon={faXmark} className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ rooms */

function RoomTile({ room, onOpen }) {
  const state = stateOf(room);
  const { stay, guest } = room;
  return (
    <button type="button" onClick={onOpen} className={`flex min-h-[8.5rem] min-w-0 flex-col rounded-xl border-2 p-3 text-left active:scale-[0.98] ${state.tile}`}>
      <span className="flex w-full items-start justify-between gap-2">
        <span className="min-w-0 text-base font-bold leading-tight text-gray-900">{room.name}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${state.badge}`}>{state.label}</span>
      </span>
      {guest ? (
        <span className="mt-1 block w-full min-w-0 text-sm text-gray-700">
          <span className="block truncate font-semibold text-gray-900">{guest.name || "Guest's name not entered"}</span>
          <span className="block">
            {room.status === "reserved" ? `${shortDay(guest.checkIn)} to ${shortDay(guest.checkOut)}` : room.leavingToday ? "Leaves today" : `Until ${shortDay(guest.checkOut)}`}
          </span>
        </span>
      ) : (
        <span className="mt-1 block text-sm text-gray-700">{naira(room.price)} a night</span>
      )}
      <span className="mt-auto block w-full pt-1.5 text-sm">
        {stay?.dueNights > 0 ? (
          <span className="font-bold text-red-700">Owes {naira(stay.due)}</span>
        ) : stay || room.paidBefore ? (
          <span className="font-semibold text-emerald-800">Paid</span>
        ) : guest ? (
          <span className="text-gray-600">No payment recorded</span>
        ) : null}
        {room.next && (
          <span className="block truncate text-gray-600">
            Next: {room.next.guestName}, {shortDay(room.next.checkIn)}
          </span>
        )}
      </span>
    </button>
  );
}

const Fact = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-sm text-gray-600">{label}</dt>
    <dd className="break-words text-base font-semibold text-gray-900">{children}</dd>
  </div>
);

function StayFacts({ guest, stay, paidBefore }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-gray-50 p-4">
      <Fact label="Guest">{guest.name || "Name not entered"}</Fact>
      <Fact label="Phone">{showPhone(guest.phone) || "None"}</Fact>
      <Fact label="Dates">
        {shortDay(guest.checkIn)} to {shortDay(guest.checkOut)}
      </Fact>
      <Fact label="Nights">{nightsFrom(guest.checkIn, guest.checkOut)}</Fact>
      {stay ? (
        <>
          <Fact label="Paid">{stay.paidNights ? `${naira(stay.paid)} for ${nightsText(stay.paidNights)}` : "Nothing yet"}</Fact>
          <Fact label="Still to pay">
            {stay.dueNights > 0 ? <span className="text-red-700">{`${naira(stay.due)} for ${nightsText(stay.dueNights)}`}</span> : <span className="text-emerald-800">Nothing</span>}
          </Fact>
        </>
      ) : (
        <Fact label="Payment">{paidBefore ? "Paid at the till" : "None recorded"}</Fact>
      )}
      {guest.notes && (
        <div className="col-span-2">
          <Fact label="Notes">{guest.notes}</Fact>
        </div>
      )}
    </dl>
  );
}

function RoomSheet({ room, busy, onClose, act }) {
  const { stay, guest } = room;
  const owes = stay ? stay.dueNights > 0 : !room.paidBefore;
  const inside = room.status === "occupied";
  return (
    <Sheet title={room.name} subtitle={`${naira(room.price)} a night`} onClose={onClose}>
      {guest && <StayFacts guest={guest} stay={stay} paidBefore={room.paidBefore} />}
      {inside && room.overdue && <p className="rounded-xl bg-red-50 px-4 py-3 text-base font-semibold text-red-800">They were due to leave by 12 noon{room.leavingToday ? " today" : ` on ${shortDay(guest.checkOut)}`}.</p>}
      {room.next && (
        <p className="text-base text-gray-800">
          Next guest: <strong>{room.next.guestName}</strong>, {shortDay(room.next.checkIn)} to {shortDay(room.next.checkOut)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {!guest && (
          <>
            <Button look="main" onClick={act.checkIn}>
              Check a guest in
            </Button>
            <Button onClick={act.reserve}>Reserve for later</Button>
          </>
        )}
        {guest && !inside && (
          <Button look="main" disabled={busy} onClick={act.arrived} className="col-span-2">
            Guest has arrived
          </Button>
        )}
        {guest && owes && (
          <Button look="pay" disabled={busy} onClick={act.pay} className={inside ? "" : "col-span-2"}>
            Take payment
          </Button>
        )}
        {inside && (
          <Button look={owes ? "plain" : "main"} disabled={busy} onClick={act.checkOut} className={owes ? "" : "col-span-2"}>
            Check out
          </Button>
        )}
        {guest && (
          <>
            <Button disabled={busy} onClick={act.dates}>
              Change dates
            </Button>
            <Button disabled={busy} onClick={act.move}>
              Move to another room
            </Button>
          </>
        )}
        {guest && !inside && stay && (
          <Button look="danger" disabled={busy} onClick={act.cancel} className="col-span-2">
            Cancel reservation
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ reservations */

function StayRow({ stay, note, children }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-base font-bold text-gray-900">{stay.guestName}</p>
        <p className="text-sm text-gray-700">
          {stay.roomName || "Any room"}, {shortDay(stay.checkIn)} to {shortDay(stay.checkOut)} ({nightsText(stay.nights)})
        </p>
        <p className="text-sm text-gray-600">
          {[
            showPhone(stay.phone),
            people(stay.adults + stay.children),
            stay.arrivalTime && `arriving ${stay.arrivalTime}`,
            // Without a room there's no price yet
            stay.due > 0 ? `${naira(stay.due)} to pay` : stay.dueNights > 0 ? "not paid yet" : "paid",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {stay.notes && <p className="text-sm text-gray-600">{stay.notes}</p>}
        {note && <p className="text-sm font-semibold text-red-700">{note}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
    </li>
  );
}

function Section({ title, hint, empty, children }) {
  const rows = children.filter(Boolean);
  if (!rows.length && !empty) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <header className="border-b border-gray-200 px-4 py-3">
        <h3 className="text-base font-bold text-gray-900">{title}</h3>
        {hint && <p className="text-sm text-gray-600">{hint}</p>}
      </header>
      {rows.length ? <ul className="divide-y divide-gray-100">{rows}</ul> : <p className="px-4 py-4 text-sm text-gray-600">{empty}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------ forms */

function DatesForm({ stay, busy, inside, onClose, onSave }) {
  const today = todayKey();
  const [checkIn, setCheckIn] = useState(stay.checkIn);
  const [checkOut, setCheckOut] = useState(stay.checkOut);
  const nights = nightsFrom(checkIn, checkOut);
  const due = Math.max(0, nights - stay.paidNights) * stay.rate;
  return (
    <Sheet title="Change dates" subtitle={`${stay.guestName}, ${stay.roomName || "any room"}`} onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!inside && (
          <>
            <DateField
              label="Arrives"
              min={today}
              value={checkIn}
              onChange={(value) => {
                if (!value) return;
                setCheckOut(addDays(value, nights));
                setCheckIn(value);
              }}
            />
            <span className="hidden sm:block" />
          </>
        )}
        <NightsFields checkIn={checkIn} checkOut={checkOut} minNights={Math.max(1, stay.paidNights)} onChange={setCheckOut} />
      </div>
      <p className="rounded-xl bg-gray-50 px-4 py-3 text-base text-gray-800">
        {nightsText(nights)}, {shortDay(checkIn)} to {shortDay(checkOut)}. {due > 0 ? `${naira(due)} to pay.` : "All paid."}
      </p>
      <Button look="main" disabled={busy || (checkIn === stay.checkIn && checkOut === stay.checkOut)} onClick={() => onSave({ checkIn, checkOut })} className="w-full">
        Save dates
      </Button>
    </Sheet>
  );
}

function ChooseRoom({ title, subtitle, rooms, busy, onClose, onChoose }) {
  const free = rooms.filter((room) => room.status === "available");
  return (
    <Sheet title={title} subtitle={subtitle} onClose={onClose}>
      {free.length === 0 && <p className="text-base text-gray-700">No room is free right now.</p>}
      <div className="grid grid-cols-2 gap-3">
        {free.map((room) => (
          <button key={room._id} type="button" disabled={busy} onClick={() => onChoose(room)} className="min-w-0 rounded-xl border-2 border-emerald-300 p-3 text-left hover:bg-emerald-50 disabled:opacity-50">
            <span className="block font-bold text-gray-900">{room.name}</span>
            <span className="block text-sm text-gray-700">{naira(room.price)} a night</span>
            {room.next && <span className="block text-sm text-gray-600">Booked from {shortDay(room.next.checkIn)}</span>}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function UnpaidForm({ message, isManager, busy, onClose, onPay, onLeave }) {
  const [reason, setReason] = useState("");
  return (
    <Sheet title="Not paid yet" onClose={onClose}>
      <p className="text-base text-gray-800">{message}</p>
      <Button look="pay" disabled={busy} onClick={onPay} className="w-full">
        Take payment
      </Button>
      {isManager && (
        <div className="space-y-3 border-t border-gray-200 pt-4">
          <TextField label="Leaving without paying: why?" value={reason} onChange={setReason} placeholder="For example: company will transfer" />
          <Button look="danger" disabled={busy || !reason.trim()} onClick={() => onLeave(reason.trim())} className="w-full">
            Check out without payment
          </Button>
        </div>
      )}
    </Sheet>
  );
}

function TableForm({ busy, onClose, onSave }) {
  const today = todayKey();
  const [form, setForm] = useState({ guestName: "", phone: "", date: today, time: "19:00", partySize: "2", notes: "" });
  const [error, setError] = useState("");
  const set = (key) => (value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
  };
  const save = () => {
    if (!form.guestName.trim()) return setError("Enter the guest's name.");
    if (!form.phone) return setError("Enter a phone number, so the guest can be reached.");
    if (!form.date || !form.time) return setError("Choose the date and time.");
    return onSave(form);
  };
  return (
    <Sheet title="Book a table" onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Guest's name" value={form.guestName} onChange={set("guestName")} placeholder="Full name" />
        <PhoneField label="Phone" value={form.phone} onChange={set("phone")} />
        <DateField label="Date" min={today} value={form.date} onChange={set("date")} />
        <DateField label="Time" type="time" value={form.time} onChange={set("time")} />
        <Field label="People" group>
          <Stepper label="People" title="How many people?" min={1} max={200} value={form.partySize} onChange={set("partySize")} />
        </Field>
      </div>
      <TextField label="Notes (optional)" value={form.notes} onChange={set("notes")} placeholder="Occasion or special requests" lines={2} />
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-base font-semibold text-red-800">
          {error}
        </p>
      )}
      <Button look="main" disabled={busy} onClick={save} className="w-full">
        Book table
      </Button>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ the screen */

export default function HotelScreen({ onNavigateToMenu }) {
  const { location } = useStaff();
  const { addItem } = useCart();
  const locationId = String(location?._id || "");
  const [board, setBoard] = useState(null);
  const [unsent, setUnsent] = useState({});
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState("rooms");
  // What is open over the board: { type, room | stay, ... }
  const [open, setOpen] = useState(null);
  const working = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, waiting] = await Promise.all([loadDesk(locationId), unsentNights()]);
      // Something being saved brings its own, newer board
      if (!working.current) setBoard(data);
      setUnsent(waiting);
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    load();
    const refresh = () => document.visibilityState === "visible" && load();
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  const shown = useMemo(() => {
    if (!board) return null;
    const fix = (stays) => stays.map((stay) => withUnsent(stay, unsent));
    return {
      ...board,
      rooms: board.rooms.map((room) => (room.stay ? { ...room, stay: withUnsent(room.stay, unsent) } : room)),
      arrivals: fix(board.arrivals),
      requests: fix(board.requests),
      upcoming: fix(board.upcoming),
      missed: fix(board.missed),
    };
  }, [board, unsent]);

  /** Does one thing at the desk. Throws when it is refused, so a form can say why. */
  const send = async (action, body) => {
    working.current = true;
    setBusy(true);
    try {
      const result = await deskAction(locationId, action, body);
      setBoard(result.board);
      setLoadError("");
      if (result.message) showToast(result.message, "success", 4000);
      return result;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const run = async (action, body) => {
    if (working.current) return null;
    try {
      const result = await send(action, body);
      // The guest's room next, with what they still have to pay
      const room =
        ["arrive", "change-dates", "move"].includes(action) &&
        result.board.rooms.find((entry) => entry.guest && (entry._id === body.roomId || (body.stayId && entry.stay?._id === body.stayId)));
      setOpen(room ? { type: "room", roomId: room._id } : null);
      return result;
    } catch (error) {
      showToast(error.message, "error", 6000);
      load();
      return null;
    }
  };

  /** Puts the nights still to pay in the cart. The stay is read again first, so nobody pays twice. */
  const takePayment = async (target) => {
    if (working.current) return;
    try {
      const [{ stay: latest }, waiting] = await Promise.all([send("stay", target), unsentNights()]);
      const stay = withUnsent(latest, waiting);
      if (stay.dueNights <= 0) return showToast(`${stay.guestName} has nothing left to pay.`, "success", 4000);
      if (!(stay.rate > 0)) return showToast(`${stay.roomName} has no price. Set one in the inventory app.`, "error", 6000);
      const room = board.rooms.find((entry) => entry._id === stay.roomId);
      addItem({
        id: stay.roomId,
        name: stay.roomName,
        category: room?.category || "Hotel",
        price: stay.rate,
        productType: ROOM_PRODUCT_TYPE,
        roomStatus: ROOM_STATUSES.OCCUPIED,
        // The nights still to pay are the last ones
        reservationDetails: toReservationDetails({
          guestName: stay.guestName,
          phone: stay.phone,
          checkIn: addDays(stay.checkOut, -stay.dueNights),
          checkOut: stay.checkOut,
          bookingId: stay._id,
          arrived: true,
        }),
      });
      setOpen(null);
      showToast(`${nightsText(stay.dueNights)} for ${stay.guestName} added to the cart.`, "success", 3000);
      return onNavigateToMenu();
    } catch (error) {
      return showToast(error.message, "error", 6000);
    }
  };

  const checkOut = async (target, guestName, extra = {}) => {
    if (working.current) return;
    try {
      await send("check-out", { ...target, ...extra });
      setOpen(null);
    } catch (error) {
      if (error.status === 402) setOpen({ type: "unpaid", target, guestName, message: error.message, leavesOn: error.leavesOn });
      else showToast(error.message, "error", 6000);
    }
  };

  const cancelStay = async (stay) => {
    const ok = await showConfirm(`${stay.guestName}, ${shortDay(stay.checkIn)} to ${shortDay(stay.checkOut)}.${stay.hasEmail ? " They get an email about it." : ""}`, {
      title: "Cancel this reservation?",
      confirmLabel: "Cancel it",
      cancelLabel: "Keep it",
      variant: "danger",
    });
    if (ok) await run("answer", { kind: "stay", stayId: stay._id, status: "cancelled" });
  };

  const answerTable = async (table, status) => {
    if (status === "cancelled") {
      const ok = await showConfirm(`${table.guestName}, ${shortDay(table.date)} at ${table.time}.${table.hasEmail ? " They get an email about it." : ""}`, {
        title: "Cancel this table?",
        confirmLabel: "Cancel it",
        cancelLabel: "Keep it",
        variant: "danger",
      });
      if (!ok) return;
    }
    await run("answer", { kind: "table", tableId: table._id, status });
  };

  /** Checks a reserved guest in, asking for a room when they have none or it is taken. */
  const arrive = (stay) => {
    const room = shown.rooms.find((entry) => entry._id === stay.roomId || (!stay.roomId && entry.name === stay.roomName));
    if (!room || room.status !== "available") return setOpen({ type: "choose", stay, action: "arrive", title: `Room for ${stay.guestName}` });
    return run("arrive", { stayId: stay._id });
  };

  const openRoom = open?.type === "room" ? shown?.rooms.find((room) => room._id === open.roomId) : null;
  const stayOf = async (room) => room.stay || (await send("stay", { roomId: room._id })).stay;
  const act = openRoom && {
    checkIn: () => setOpen({ type: "guest", mode: "check-in", room: openRoom }),
    reserve: () => setOpen({ type: "guest", mode: "reserve", room: openRoom }),
    arrived: () => run("arrive", { roomId: openRoom._id }),
    pay: () => takePayment({ roomId: openRoom._id }),
    checkOut: async () => {
      const ok = await showConfirm(
        openRoom.guest.checkOut > shown.today ? `They are booked until ${shortDay(openRoom.guest.checkOut)}. The room will be free for the next guest.` : "The room will be free for the next guest.",
        { title: `Check ${openRoom.guest.name || "the guest"} out of ${openRoom.name}?`, confirmLabel: "Check out", cancelLabel: "Not yet" }
      );
      if (ok) await checkOut({ roomId: openRoom._id }, openRoom.guest.name);
    },
    dates: async () => {
      try {
        setOpen({ type: "dates", stay: withUnsent(await stayOf(openRoom), unsent), inside: openRoom.status === "occupied" });
      } catch (error) {
        showToast(error.message, "error", 6000);
      }
    },
    move: () => setOpen({ type: "choose", fromRoom: openRoom, action: "move", title: `Move ${openRoom.guest.name || "the guest"}` }),
    cancel: () => cancelStay(openRoom.stay),
  };

  const rooms = shown?.rooms || [];
  const count = (status) => rooms.filter((room) => room.status === status).length;
  const owing = rooms.filter((room) => room.status === "occupied" && room.stay?.dueNights > 0);
  const tablesToday = (shown?.tables || []).filter((table) => table.date === shown.today);
  const tablesLater = (shown?.tables || []).filter((table) => table.date !== shown.today);
  const waitingStays = (shown?.requests.length || 0) + (shown?.arrivals.length || 0);
  const waitingTables = (shown?.tables || []).filter((table) => table.status === "requested").length;
  const views = [
    { key: "rooms", label: "Rooms" },
    { key: "reservations", label: "Reservations", count: waitingStays },
    { key: "tables", label: "Tables", count: waitingTables },
  ];

  const stayButtons = (stay, { request = false, arriving = false, missed = false } = {}) => (
    <>
      {request && (
        <Button look="main" disabled={busy} onClick={() => run("answer", { kind: "stay", stayId: stay._id, status: "confirmed" })}>
          Confirm
        </Button>
      )}
      {arriving && (
        <Button look="main" disabled={busy} onClick={() => arrive(stay)}>
          Check in
        </Button>
      )}
      {!request && !missed && stay.dueNights > 0 && stay.roomId && (
        <Button look="pay" disabled={busy} onClick={() => takePayment({ stayId: stay._id })}>
          Take payment
        </Button>
      )}
      {!request && (
        <Button disabled={busy} onClick={() => setOpen({ type: "dates", stay, inside: false })}>
          Dates
        </Button>
      )}
      {!(stay.paidNights > 0) && (
        <Button look="danger" disabled={busy} onClick={() => cancelStay(stay)}>
          {request ? "Turn down" : "Cancel"}
        </Button>
      )}
    </>
  );
  const tableRow = (table) => (
    <li key={table._id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-base font-bold text-gray-900">
          {table.time} {table.guestName}
        </p>
        <p className="text-sm text-gray-700">
          {[shortDay(table.date), people(table.partySize), showPhone(table.phone), table.area, table.occasion].filter(Boolean).join(" · ")}
        </p>
        {table.notes && <p className="text-sm text-gray-600">{table.notes}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {table.status === "requested" && (
          <Button look="main" disabled={busy} onClick={() => answerTable(table, "confirmed")}>
            Confirm
          </Button>
        )}
        {table.status === "confirmed" && table.date === shown.today && (
          <Button look="main" disabled={busy} onClick={() => answerTable(table, "completed")}>
            They&apos;re seated
          </Button>
        )}
        {table.status === "completed" ? (
          <span className="text-sm font-semibold text-emerald-800">Seated</span>
        ) : (
          <Button look="danger" disabled={busy} onClick={() => answerTable(table, "cancelled")}>
            {table.status === "requested" ? "Turn down" : "Cancel"}
          </Button>
        )}
      </div>
    </li>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-gray-50">
      <div className="shrink-0 border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-100 text-cyan-800">
              <FontAwesomeIcon icon={faBed} className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold text-gray-900">Hotel desk</h2>
              {shown && (
                <p className="text-sm text-gray-600">
                  {count("available")} free, {count("occupied")} in use, {count("reserved")} held
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {view === "tables" ? (
              <Button look="main" disabled={!shown} onClick={() => setOpen({ type: "table" })}>
                <FontAwesomeIcon icon={faUtensils} className="mr-2 h-4 w-4" />
                Book a table
              </Button>
            ) : (
              <Button look="main" disabled={!shown} onClick={() => setOpen({ type: "pick" })}>
                <FontAwesomeIcon icon={faCalendarPlus} className="mr-2 h-4 w-4" />
                Reserve a room
              </Button>
            )}
            <Button onClick={load} disabled={loading} aria-label="Refresh" className="!px-3">
              <FontAwesomeIcon icon={faRotate} className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1">
          {views.map((entry) => (
            <button
              key={entry.key}
              type="button"
              aria-pressed={view === entry.key}
              onClick={() => setView(entry.key)}
              className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-2 text-sm font-semibold ${view === entry.key ? "bg-white text-gray-900 shadow" : "text-gray-700"}`}
            >
              {entry.label}
              {entry.count > 0 && <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-xs font-bold leading-none text-amber-950">{entry.count}</span>}
            </button>
          ))}
        </div>
      </div>

      {loadError && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950">
          <FontAwesomeIcon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span>
            {loadError}
            {shown ? " Showing the rooms as last loaded." : ""}
          </span>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {!shown ? (
          !loadError && (
            <div className="flex h-40 items-center justify-center" aria-label="Loading">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-cyan-600 border-t-transparent" />
            </div>
          )
        ) : view === "rooms" ? (
          <>
            {owing.length > 0 && (
              <p className="text-sm text-gray-700">
                <strong className="text-red-700">{naira(owing.reduce((sum, room) => sum + room.stay.due, 0))}</strong> to collect from {owing.length} {owing.length === 1 ? "room" : "rooms"}
              </p>
            )}
            {rooms.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-base text-gray-700">No rooms yet. An admin adds them in the inventory app, under Hotel, Rooms.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                {rooms.map((room) => (
                  <RoomTile key={room._id} room={room} onOpen={() => setOpen({ type: "room", roomId: room._id })} />
                ))}
              </div>
            )}
          </>
        ) : view === "reservations" ? (
          <>
            <Section title="Website requests" hint="Confirm or turn down. The guest gets an email.">
              {shown.requests.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {stayButtons(stay, { request: true })}
                </StayRow>
              ))}
            </Section>
            <Section title="Arriving today" empty="Nobody else is due today.">
              {shown.arrivals.map((stay) => (
                <StayRow key={stay._id} stay={stay} note={stay.checkIn < shown.today ? `Expected ${shortDay(stay.checkIn)}` : ""}>
                  {stayButtons(stay, { arriving: true })}
                </StayRow>
              ))}
            </Section>
            <Section title="Coming later" empty="No later reservations.">
              {shown.upcoming.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {stayButtons(stay)}
                </StayRow>
              ))}
            </Section>
            <Section title="Didn't arrive" hint="Their dates have passed and nobody checked them in.">
              {shown.missed.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {stayButtons(stay, { missed: true })}
                </StayRow>
              ))}
            </Section>
          </>
        ) : (
          <>
            <Section title="Tables today" empty="No tables booked for today.">
              {tablesToday.map(tableRow)}
            </Section>
            <Section title="Other days" empty="No tables booked for other days.">
              {tablesLater.map(tableRow)}
            </Section>
          </>
        )}
      </div>

      {openRoom && <RoomSheet room={openRoom} busy={busy} act={act} onClose={() => setOpen(null)} />}
      {open?.type === "pick" && (
        <Sheet title="Reserve which room?" onClose={() => setOpen(null)}>
          <div className="grid grid-cols-2 gap-3">
            {rooms.map((room) => (
              <button key={room._id} type="button" onClick={() => setOpen({ type: "guest", mode: "reserve", room })} className={`min-w-0 rounded-xl border-2 p-3 text-left ${stateOf(room).tile}`}>
                <span className="block font-bold text-gray-900">{room.name}</span>
                <span className="block text-sm text-gray-700">{room.guest ? `Taken until ${shortDay(room.guest.checkOut)}` : `${naira(room.price)} a night`}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {open?.type === "guest" && (
        <RoomReservationModal
          product={{ _id: open.room._id, name: open.room.name, salePriceIncTax: open.room.price }}
          mode={open.mode}
          onClose={() => setOpen(null)}
          onConfirm={async (guest) => {
            await send(open.mode, { roomId: open.room._id, ...guest });
            // Their room opens next, so the payment can be taken
            setOpen(open.mode === "check-in" ? { type: "room", roomId: open.room._id } : null);
          }}
        />
      )}
      {open?.type === "dates" && (
        <DatesForm stay={open.stay} inside={open.inside} busy={busy} onClose={() => setOpen(null)} onSave={(dates) => run("change-dates", { stayId: open.stay._id, ...dates })} />
      )}
      {open?.type === "choose" && (
        <ChooseRoom
          title={open.title}
          subtitle={open.action === "move" ? `Now in ${open.fromRoom.name}. The price they agreed stays the same.` : `Until ${shortDay(open.stay.checkOut)}`}
          rooms={rooms}
          busy={busy}
          onClose={() => setOpen(null)}
          onChoose={(room) => run(open.action, open.action === "move" ? { fromRoomId: open.fromRoom._id, roomId: room._id } : { stayId: open.stay._id, roomId: room._id })}
        />
      )}
      {open?.type === "unpaid" && (
        <UnpaidForm
          message={open.message}
          isManager={shown.isManager}
          busy={busy}
          onClose={() => setOpen(null)}
          onPay={async () => {
            // Leaving early: they pay for the nights stayed, so the stay ends today
            if (open.leavesOn && !(await run("change-dates", { ...open.target, checkOut: open.leavesOn }))) return;
            await takePayment(open.target);
          }}
          onLeave={(reason) => checkOut(open.target, open.guestName, { leaveUnpaid: true, reason })}
        />
      )}
      {open?.type === "table" && <TableForm busy={busy} onClose={() => setOpen(null)} onSave={(form) => run("reserve-table", form)} />}
    </div>
  );
}
