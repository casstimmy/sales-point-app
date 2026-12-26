/**
 * Looking after the hotel's rooms at the Hotel till, shared by the whole screen:
 *
 * - The Rooms category on MENU: each room's card shows its guest, and tapping it opens the room here
 *   to take a payment, check out, change dates or move. A free room opens the form that sells it.
 * - The RESERVATIONS tab (ReservationsScreen): website requests, arrivals and later stays.
 *
 * Payment is an ordinary sale: "Take payment" puts the nights still to pay in the cart and opens the
 * payment. Guests need a connection, because every till, the inventory app and the website share the
 * same rooms; without one a room can still be sold.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTriangleExclamation, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCart } from "../../context/CartContext";
import { useStaff } from "../../context/StaffContext";
import { addDays, nightsFrom, nightsText, shortDay, todayKey } from "../../lib/dayKeys";
import { deskAction, loadDesk, unsentNights, whyRoomIsTaken } from "../../lib/hotelDeskClient";
import { isHotelLocation } from "../../lib/hotelLocation";
import { ROOM_PRODUCT_TYPE, ROOM_STATUSES, getRoomStatusLabel, isRoomUnavailable, toReservationDetails } from "../../lib/roomReservations";
import { showConfirm } from "../common/ConfirmDialog";
import { showToast } from "../common/Toast";
import { DateField, TextField, showPhone } from "../common/TouchFields";
import RoomReservationModal, { NightsFields } from "./RoomReservationModal";

const REFRESH_MS = 120000;
export const naira = (value) => `₦${Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

const HotelDeskContext = createContext(null);
export const useHotelDesk = () => useContext(HotelDeskContext);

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
export const Button = ({ look = "plain", className = "", ...props }) => (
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

/* ------------------------------------------------------------------ a room */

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

/** A room somebody has, or is being held for. */
function RoomSheet({ room, busy, onClose, act }) {
  const { stay, guest } = room;
  const owes = stay ? stay.dueNights > 0 : !room.paidBefore;
  const inside = room.status === "occupied";
  return (
    <Sheet title={room.name} subtitle={`${naira(room.price)} a night`} onClose={onClose}>
      <StayFacts guest={guest} stay={stay} paidBefore={room.paidBefore} />
      {inside && room.overdue && <p className="rounded-xl bg-red-50 px-4 py-3 text-base font-semibold text-red-800">They were due to leave by 12 noon{room.leavingToday ? " today" : ` on ${shortDay(guest.checkOut)}`}.</p>}
      {room.next && (
        <p className="text-base text-gray-800">
          Next guest: <strong>{room.next.guestName}</strong>, {shortDay(room.next.checkIn)} to {shortDay(room.next.checkOut)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {!inside && (
          <Button look="main" disabled={busy} onClick={act.arrived} className="col-span-2">
            Guest has arrived
          </Button>
        )}
        {owes && (
          <Button look="pay" disabled={busy} onClick={act.pay} className={inside ? "" : "col-span-2"}>
            Take payment
          </Button>
        )}
        {inside && (
          <Button look={owes ? "plain" : "main"} disabled={busy} onClick={act.checkOut} className={owes ? "" : "col-span-2"}>
            Check out
          </Button>
        )}
        <Button disabled={busy} onClick={act.dates}>
          Change dates
        </Button>
        <Button disabled={busy} onClick={act.move}>
          Move to another room
        </Button>
        {!inside && stay && (
          <Button look="danger" disabled={busy} onClick={act.cancel} className="col-span-2">
            Cancel reservation
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/** How the rooms stand, above their cards on MENU. */
export function RoomsSummary() {
  const { board, loadError } = useHotelDesk();
  const rooms = board?.rooms || [];
  const count = (status) => rooms.filter((room) => room.status === status).length;
  const owed = rooms.reduce((sum, room) => sum + (room.status === "occupied" ? room.stay?.due || 0 : 0), 0);
  return (
    <>
      {board && (
        <p className="text-sm text-gray-700">
          {count("available")} free, {count("occupied")} in use, {count("reserved")} held
          {owed > 0 && <strong className="text-red-700"> · {naira(owed)} to collect</strong>}
        </p>
      )}
      {loadError && (
        <p className="mt-1 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <FontAwesomeIcon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span>
            {loadError} {board ? "Showing the rooms as last loaded." : "You can still sell a free room."}
          </span>
        </p>
      )}
    </>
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

/** Which room? Free ones only, unless it is for a later day (evenTaken). */
function ChooseRoom({ title, subtitle, rooms, evenTaken = false, busy, onClose, onChoose }) {
  const offered = evenTaken ? rooms : rooms.filter((room) => room.status === "available");
  return (
    <Sheet title={title} subtitle={subtitle} onClose={onClose}>
      {offered.length === 0 && <p className="text-base text-gray-700">No room is free right now.</p>}
      <div className="grid grid-cols-2 gap-3">
        {offered.map((room) => (
          <button
            key={room._id}
            type="button"
            disabled={busy}
            onClick={() => onChoose(room)}
            className={`min-w-0 rounded-xl border-2 p-3 text-left hover:bg-gray-50 disabled:opacity-50 ${room.guest ? "border-amber-300" : "border-emerald-300"}`}
          >
            <span className="block font-bold text-gray-900">{room.name}</span>
            <span className="block text-sm text-gray-700">{room.guest ? `Taken until ${shortDay(room.guest.checkOut)}` : `${naira(room.price)} a night`}</span>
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

/* ------------------------------------------------------------------ the desk */

/** onShowMenu: brings MENU to the front, where the cart is paid. */
export function HotelDeskProvider({ onShowMenu, children }) {
  const { location } = useStaff();
  const { addItem, setShowPaymentPanel } = useCart();
  const atHotel = isHotelLocation(location);
  const locationId = String(location?._id || "");
  const [loaded, setLoaded] = useState(null);
  const [unsent, setUnsent] = useState({});
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  // What is open over the screen: { type, room | stay, ... }
  const [open, setOpen] = useState(null);
  const working = useRef(false);

  const load = useCallback(async () => {
    if (!atHotel) return;
    setLoading(true);
    try {
      const [data, waiting] = await Promise.all([loadDesk(locationId), unsentNights()]);
      // Something being saved brings its own, newer rooms
      if (!working.current) setLoaded(data);
      setUnsent(waiting);
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, [atHotel, locationId]);

  useEffect(() => {
    if (!atHotel) return undefined;
    load();
    const refresh = () => document.visibilityState === "visible" && load();
    // A sale changes rooms twice: when it is made here, and when it reaches the stays. Several of
    // these events come together, so wait for the last.
    let soon = null;
    const refreshSoon = () => {
      clearTimeout(soon);
      soon = setTimeout(refresh, 1000);
    };
    const timer = setInterval(refresh, REFRESH_MS);
    const listened = [
      [window, "online", refresh],
      [window, "transactions:completed", refreshSoon],
      [window, "pos:sync-state-changed", refreshSoon],
      [document, "visibilitychange", refresh],
    ];
    listened.forEach(([target, name, listener]) => target.addEventListener(name, listener));
    return () => {
      clearInterval(timer);
      clearTimeout(soon);
      listened.forEach(([target, name, listener]) => target.removeEventListener(name, listener));
    };
  }, [atHotel, load]);

  const board = useMemo(() => {
    if (!atHotel || !loaded) return null;
    const fix = (stays) => stays.map((stay) => withUnsent(stay, unsent));
    return {
      ...loaded,
      rooms: loaded.rooms.map((room) => (room.stay ? { ...room, stay: withUnsent(room.stay, unsent) } : room)),
      arrivals: fix(loaded.arrivals),
      requests: fix(loaded.requests),
      upcoming: fix(loaded.upcoming),
      missed: fix(loaded.missed),
    };
  }, [atHotel, loaded, unsent]);
  const rooms = board?.rooms || [];
  const roomOf = (id) => rooms.find((room) => room._id === String(id || "")) || null;
  const close = () => setOpen(null);

  /** Does one thing at the desk. Throws when it is refused, so a form can say why. */
  const send = async (action, body) => {
    working.current = true;
    setBusy(true);
    try {
      const result = await deskAction(locationId, action, body);
      setLoaded(result.board);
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

  const addRoom = (room, roomStatus, booking) =>
    addItem({
      id: room._id,
      name: room.name,
      category: room.category || "Hotel",
      price: room.price,
      productType: ROOM_PRODUCT_TYPE,
      roomStatus,
      reservationDetails: toReservationDetails(booking),
    });

  /** A free room for a guest who pays now: into the cart, like anything else on MENU. */
  const sell = async (room, booking) => {
    const reason = await whyRoomIsTaken({ roomId: room._id, from: booking.checkIn, to: booking.checkOut });
    if (reason) throw new Error(reason);
    addRoom(room, booking.arrived ? ROOM_STATUSES.OCCUPIED : ROOM_STATUSES.RESERVED, booking);
    close();
    onShowMenu();
  };

  /** Puts the nights still to pay in the cart. The stay is read again first, so nobody pays twice. */
  const takePayment = async (target) => {
    if (working.current) return;
    try {
      const [{ stay: latest }, waiting] = await Promise.all([send("stay", target), unsentNights()]);
      const stay = withUnsent(latest, waiting);
      if (stay.dueNights <= 0) return showToast(`${stay.guestName} has nothing left to pay.`, "success", 4000);
      if (!(stay.rate > 0)) return showToast(`${stay.roomName} has no price. Set one in the inventory app.`, "error", 6000);
      addRoom({ _id: stay.roomId, name: stay.roomName, category: roomOf(stay.roomId)?.category, price: stay.rate }, ROOM_STATUSES.OCCUPIED, {
        guestName: stay.guestName,
        phone: stay.phone,
        // The nights still to pay are the last ones
        checkIn: addDays(stay.checkOut, -stay.dueNights),
        checkOut: stay.checkOut,
        bookingId: stay._id,
        arrived: true,
      });
      close();
      setShowPaymentPanel(true);
      return onShowMenu();
    } catch (error) {
      return showToast(error.message, "error", 6000);
    }
  };

  const checkOut = async (target, extra = {}) => {
    if (working.current) return;
    try {
      await send("check-out", { ...target, ...extra });
      close();
    } catch (error) {
      if (error.status === 402) setOpen({ type: "unpaid", target, message: error.message, leavesOn: error.leavesOn });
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
    if (ok) await run("answer", { stayId: stay._id, status: "cancelled" });
  };

  /** Checks a reserved guest in, asking for a room when they have none or somebody is in it. */
  const arrive = (stay) => {
    const room = rooms.find((entry) => entry._id === stay.roomId || (!stay.roomId && entry.name === stay.roomName));
    if (room && (room.status === "available" || room.stay?._id === stay._id)) return run("arrive", { stayId: stay._id });
    return setOpen({ type: "choose", title: `Room for ${stay.guestName}`, subtitle: `Until ${shortDay(stay.checkOut)}`, onChoose: (chosen) => run("arrive", { stayId: stay._id, roomId: chosen._id }) });
  };

  /** A room tapped on MENU: its guest, or the form that sells it. */
  const openRoom = (product) => {
    const id = String(product._id || product.id);
    const room = roomOf(id);
    if (room?.guest) return setOpen({ type: "room", roomId: id });
    if (!room && isRoomUnavailable(product)) {
      return showToast(`${product.name} is ${getRoomStatusLabel(product.roomStatus).toLowerCase()}.${atHotel ? " Its guest shows here when the internet is back." : ""}`, "info", 5000);
    }
    return setOpen({ type: "book", room: room || { _id: id, name: product.name, category: product.category, price: product.salePriceIncTax } });
  };

  /** A room to reserve, for the RESERVATIONS tab. */
  const reserveRoom = () =>
    setOpen({ type: "choose", title: "Reserve which room?", evenTaken: true, onChoose: (room) => setOpen({ type: "book", room, later: true }) });

  const shownRoom = open?.type === "room" ? roomOf(open.roomId) : null;
  // The room's guest, by their stay when they have a record
  const who = shownRoom && (shownRoom.stay ? { stayId: shownRoom.stay._id } : { roomId: shownRoom._id });
  const act = shownRoom && {
    arrived: () => run("arrive", who),
    pay: () => takePayment(who),
    checkOut: async () => {
      const ok = await showConfirm(
        shownRoom.guest.checkOut > board.today ? `They are booked until ${shortDay(shownRoom.guest.checkOut)}. The room will be free for the next guest.` : "The room will be free for the next guest.",
        { title: `Check ${shownRoom.guest.name || "the guest"} out of ${shownRoom.name}?`, confirmLabel: "Check out", cancelLabel: "Not yet" }
      );
      if (ok) await checkOut(who);
    },
    dates: async () => {
      try {
        const stay = shownRoom.stay || withUnsent((await send("stay", who)).stay, unsent);
        setOpen({ type: "dates", stay, inside: shownRoom.status === "occupied" });
      } catch (error) {
        showToast(error.message, "error", 6000);
      }
    },
    move: () =>
      setOpen({
        type: "choose",
        title: `Move ${shownRoom.guest.name || "the guest"}`,
        subtitle: `Now in ${shownRoom.name}. The price they agreed stays the same.`,
        onChoose: (room) => run("move", { stayId: shownRoom.stay?._id, fromRoomId: shownRoom._id, roomId: room._id }),
      }),
    cancel: () => cancelStay(shownRoom.stay),
  };

  const desk = {
    atHotel,
    board,
    loadError,
    loading,
    busy,
    reload: load,
    roomOf,
    openRoom,
    reserveRoom,
    arrive,
    takePayment,
    cancelStay,
    confirmStay: (stay) => run("answer", { stayId: stay._id, status: "confirmed" }),
    changeDates: (stay) => setOpen({ type: "dates", stay, inside: false }),
  };

  return (
    <HotelDeskContext.Provider value={desk}>
      {children}
      {shownRoom?.guest && <RoomSheet room={shownRoom} busy={busy} act={act} onClose={close} />}
      {open?.type === "book" && (
        <RoomReservationModal
          room={open.room}
          later={open.later}
          onClose={close}
          onSell={(booking) => sell(open.room, booking)}
          onPayLater={
            board
              ? async (booking) => {
                  await send(booking.arrived ? "check-in" : "reserve", { roomId: open.room._id, ...booking });
                  close();
                }
              : undefined
          }
        />
      )}
      {open?.type === "dates" && <DatesForm stay={open.stay} inside={open.inside} busy={busy} onClose={close} onSave={(dates) => run("change-dates", { stayId: open.stay._id, ...dates })} />}
      {open?.type === "choose" && <ChooseRoom title={open.title} subtitle={open.subtitle} evenTaken={open.evenTaken} rooms={rooms} busy={busy} onClose={close} onChoose={open.onChoose} />}
      {open?.type === "unpaid" && (
        <UnpaidForm
          message={open.message}
          isManager={board?.isManager}
          busy={busy}
          onClose={close}
          onPay={async () => {
            // Leaving early: they pay for the nights stayed, so the stay ends today
            if (open.leavesOn && !(await run("change-dates", { ...open.target, checkOut: open.leavesOn }))) return;
            await takePayment(open.target);
          }}
          onLeave={(reason) => checkOut(open.target, { leaveUnpaid: true, reason })}
        />
      )}
    </HotelDeskContext.Provider>
  );
}
