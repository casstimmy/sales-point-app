/**
 * A guest and their dates for a room.
 *
 * mode "sell" (MENU): the room is added to the sale; asks whether they are taking it now or later.
 * mode "check-in" and "reserve" (HOTEL tab): the desk saves it; paying comes after.
 * onConfirm gets { guestName, phone, checkIn, checkOut, adults, notes, arrived }. If it throws, the
 * reason is shown here.
 */
import { useState } from "react";
import Stepper from "../common/Stepper";
import { DateField, Field, PhoneField, TextField } from "../common/TouchFields";
import { addDays, nightsFrom, nightsText, shortDay, todayKey } from "../../lib/dayKeys";

const WORDS = {
  sell: { title: "Book room", submit: "Add to sale", busy: "Checking…" },
  "check-in": { title: "Check a guest in", submit: "Check in", busy: "Checking in…" },
  reserve: { title: "Reserve room", submit: "Reserve", busy: "Reserving…" },
};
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

function RoomForm({ product, mode, onClose, onConfirm }) {
  const today = todayKey();
  const words = WORDS[mode];
  const [guest, setGuest] = useState({ guestName: "", phone: "", notes: "", adults: "1" });
  const [later, setLater] = useState(mode === "reserve");
  const [checkIn, setCheckIn] = useState(today);
  const [checkOut, setCheckOut] = useState(addDays(today, 1));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
  const rate = Math.round(product.salePriceIncTax || 0);
  const nights = nightsFrom(checkIn, checkOut);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!guest.guestName.trim()) return setError("Enter the guest's name.");
    if (later && !guest.phone) return setError("Enter a phone number, so the guest can be reached.");
    setBusy(true);
    setError("");
    try {
      await onConfirm({ guestName: guest.guestName.trim(), phone: guest.phone, notes: guest.notes.trim(), adults: Number(guest.adults) || 1, checkIn, checkOut, arrived: !later });
    } catch (confirmError) {
      setError(confirmError.message);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} aria-label={words.title} className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
        <div className="shrink-0 bg-gradient-to-r from-cyan-600 to-cyan-700 px-5 py-4 text-white">
          <div className="text-lg font-bold">{words.title}</div>
          <div className="mt-0.5 text-sm text-cyan-50">
            {product.name}, {naira(rate)} a night
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {mode === "sell" && (
            <div role="group" aria-label="When are they coming?" className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1">
              {[
                [false, "Checking in now"],
                [true, "Coming later"],
              ].map(([value, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={later === value}
                  onClick={() => {
                    setLater(value);
                    if (!value) arriveOn(today);
                  }}
                  className={`rounded-lg py-2.5 text-base font-semibold ${later === value ? "bg-white text-cyan-800 shadow" : "text-neutral-600"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Guest's name" value={guest.guestName} onChange={set("guestName")} placeholder="Full name" />
            <PhoneField label={later ? "Phone" : "Phone (optional)"} value={guest.phone} onChange={set("phone")} />
            {later && <DateField label="Arrives" min={today} value={checkIn} onChange={arriveOn} />}
            {later && <span className="hidden sm:block" />}
            <NightsFields checkIn={checkIn} checkOut={checkOut} onChange={setCheckOut} />
            {mode !== "sell" && (
              <Field label="Adults" group>
                <Stepper label="Adults" title="How many adults?" min={1} max={20} value={guest.adults} onChange={set("adults")} />
              </Field>
            )}
          </div>
          <TextField label="Notes (optional)" value={guest.notes} onChange={set("notes")} placeholder="Arrival time or special requests" lines={2} />

          <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-100 bg-cyan-50 px-4 py-3 text-cyan-950">
            <span className="text-sm">
              {nightsText(nights)} × {naira(rate)}
              <span className="block text-cyan-800">
                {shortDay(checkIn)} to {shortDay(checkOut)}
              </span>
            </span>
            <span className="text-xl font-bold">{naira(nights * rate)}</span>
          </div>
          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-3 border-t border-neutral-200 px-5 py-4">
          <button type="button" onClick={onClose} className="rounded-xl border border-neutral-300 px-5 py-2.5 text-base font-semibold text-neutral-700 hover:bg-neutral-50">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded-xl bg-cyan-600 px-5 py-2.5 text-base font-bold text-white hover:bg-cyan-700 disabled:opacity-50">
            {busy ? words.busy : words.submit}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function RoomReservationModal({ product, mode = "sell", ...rest }) {
  // Each room starts with an empty form
  return product ? <RoomForm key={product._id || product.id} product={product} mode={mode} {...rest} /> : null;
}
