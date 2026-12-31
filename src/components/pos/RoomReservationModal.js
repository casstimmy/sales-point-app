/**
 * A guest and their dates for a room or a whole flat, taking it now or coming later (later: start with
 * that).
 *
 * onSell: the room goes into the cart, for all of its price or the part they pay now (paying).
 * onPayLater, at the Hotel till: the guest is checked in or the room reserved now, and pays after.
 * Both get { guestName, phone, checkIn, checkOut, adults, notes, arrived }. If one throws, the reason
 * is shown here.
 */
import { useState } from "react";
import Stepper from "../common/Stepper";
import { Choice, DateField, Field, MoneyField, PhoneField, TextField } from "../common/TouchFields";
import { addDays, nightsFrom, nightsText, shortDay, timeText, todayKey } from "../../lib/dayKeys";

const naira = (value) => `₦${Math.round(Number(value) || 0).toLocaleString()}`;

/** The nights of a stay: a stepper, with the leaving date beside it. */
export function NightsFields({ checkIn, checkOut, minNights = 1, onChange }) {
  return (
    <>
      <Field label="Nights" group>
        <Stepper label="Nights" title="How many nights?" min={minNights} max={365} value={String(nightsFrom(checkIn, checkOut))} onChange={(value) => onChange(addDays(checkIn, Number(value) || minNights))} />
      </Field>
      <DateField label="Leaves" min={addDays(checkIn, minNights)} value={checkOut} onChange={(value) => value > checkIn && onChange(value)} />
    </>
  );
}

const showOnScreen = (node) => node?.scrollIntoView({ block: "nearest" });

/**
 * All of what is owed now, or part of it. part: null for all, else the digits typed. due: the most they
 * can pay.
 */
export function PayNowFields({ due, part, onChange }) {
  const left = due - Number(part);
  return (
    <div className="space-y-3">
      <Choice
        label="How much are they paying now?"
        options={[
          [false, "Pay all of it"],
          [true, "Pay part now"],
        ]}
        value={part !== null}
        onChange={(isPart) => onChange(isPart ? "" : null)}
      />
      {part !== null && (
        <div ref={showOnScreen} className="grid items-center gap-x-4 gap-y-2 sm:grid-cols-2">
          <MoneyField label="Paying now" value={part} onChange={onChange} hint={`Out of ${naira(due)}`} />
          {Number(part) > 0 && left > 0 && <p className="text-base font-semibold text-red-700">{naira(left)} will be left to pay before they check out.</p>}
        </div>
      )}
    </div>
  );
}

/** The amount being paid now. Throws when it can't be. */
export function amountPaying(due, part) {
  if (part === null) return due;
  if (!(Number(part) > 0)) throw new Error("Enter how much they are paying now.");
  if (Number(part) > due) throw new Error(`That is more than the ${naira(due)} they have to pay.`);
  return Number(part);
}

/** checkOutTime: "HH:MM", when guests leave. */
export default function RoomReservationModal({ room, checkOutTime, later: startsLater = false, onClose, onSell, onPayLater }) {
  const today = todayKey();
  const [guest, setGuest] = useState({ guestName: "", phone: "", notes: "", adults: "1" });
  const [later, setLater] = useState(startsLater);
  const [checkIn, setCheckIn] = useState(today);
  const [checkOut, setCheckOut] = useState(addDays(today, 1));
  const [part, setPart] = useState(null);
  const [error, setError] = useState("");
  // The button being worked on: "sell" or "later"
  const [busy, setBusy] = useState("");

  const set = (key) => (value) => {
    setGuest((current) => ({ ...current, [key]: value }));
    setError("");
  };
  const arriveOn = (day) => {
    if (!day || day < today) return;
    setCheckOut(addDays(day, nightsFrom(checkIn, checkOut)));
    setCheckIn(day);
    setError("");
  };
  const rate = Number(room.price) || 0;
  const nights = nightsFrom(checkIn, checkOut);
  const total = Math.round(nights * rate);

  const submit = async (button) => {
    if (busy) return;
    if (!guest.guestName.trim()) return setError("Enter the guest's name.");
    if (later && !guest.phone) return setError("Enter a phone number, so the guest can be reached.");
    setBusy(button);
    setError("");
    try {
      const booking = { guestName: guest.guestName.trim(), phone: guest.phone, notes: guest.notes.trim(), adults: Number(guest.adults) || 1, checkIn, checkOut, arrived: !later };
      await (button === "sell" ? onSell({ ...booking, paying: amountPaying(total, part) }) : onPayLater(booking));
    } catch (refusal) {
      setError(refusal.message);
      setBusy("");
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit("sell");
        }}
        aria-label={`Book ${room.name}`}
        className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
        <div className="shrink-0 bg-gradient-to-r from-cyan-600 to-cyan-700 px-5 py-4 text-white">
          <div className="text-lg font-bold">{room.name}</div>
          <div className="mt-0.5 text-sm text-cyan-50">{naira(rate)} a night</div>
          {room.isFlat && <div className="text-sm text-cyan-50">The whole flat: {room.inside.map((one) => one.name).join(", ")}</div>}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <Choice
            label="When are they coming?"
            options={[
              [false, "Checking in now"],
              [true, "Coming later"],
            ]}
            value={later}
            onChange={(value) => {
              setLater(value);
              if (!value) arriveOn(today);
            }}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Guest's name" value={guest.guestName} onChange={set("guestName")} placeholder="Full name" />
            <PhoneField label={later ? "Phone" : "Phone (optional)"} value={guest.phone} onChange={set("phone")} />
            {later && <DateField label="Arrives" min={today} value={checkIn} onChange={arriveOn} />}
            {later && <span className="hidden sm:block" />}
            <NightsFields checkIn={checkIn} checkOut={checkOut} onChange={setCheckOut} />
            <Field label="Adults" group>
              <Stepper label="Adults" title="How many adults?" min={1} max={20} value={guest.adults} onChange={set("adults")} />
            </Field>
            <TextField label="Notes (optional)" value={guest.notes} onChange={set("notes")} placeholder="Special requests" />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-100 bg-cyan-50 px-4 py-3 text-cyan-950">
            <span className="text-sm">
              {nightsText(nights)} × {naira(rate)}
              <span className="block text-cyan-800">
                {shortDay(checkIn)} to {shortDay(checkOut)}, out by {timeText(checkOutTime)}
              </span>
            </span>
            <span className="text-xl font-bold">{naira(total)}</span>
          </div>
          {total > 0 && (
            <PayNowFields
              due={total}
              part={part}
              onChange={(value) => {
                setPart(value);
                setError("");
              }}
            />
          )}
          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap justify-end gap-3 border-t border-neutral-200 px-5 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-neutral-300 px-5 py-2.5 text-base font-semibold text-neutral-700 hover:bg-neutral-50">
            Cancel
          </button>
          {onPayLater && (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => submit("later")}
              className="rounded-xl border border-cyan-600 px-5 py-2.5 text-base font-semibold text-cyan-800 hover:bg-cyan-50 disabled:opacity-50"
            >
              {busy === "later" ? "Saving…" : later ? "Reserve, pay later" : "Check in, pay later"}
            </button>
          )}
          <button type="submit" disabled={Boolean(busy)} className="rounded-xl bg-cyan-600 px-5 py-2.5 text-base font-bold text-white hover:bg-cyan-700 disabled:opacity-50">
            {busy === "sell" ? "Checking…" : "Add to sale"}
          </button>
        </div>
      </form>
    </div>
  );
}
