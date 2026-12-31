/**
 * RESERVATIONS tab (Hotel till only): website requests to answer, guests arriving today, later stays
 * and guests who didn't come. The rooms themselves are the Rooms category on MENU.
 */
import { useEffect } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarPlus, faClock, faRotate, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import { nightsText, shortDay, timeText } from "../../lib/dayKeys";
import { showPhone } from "../common/TouchFields";
import { Button, naira, useHotelDesk } from "./HotelDesk";

const people = (count) => `${count} ${count === 1 ? "person" : "people"}`;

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
            stay.settled > 0 && stay.due > 0 && `${naira(stay.paid)} paid`,
            // Without a room there's no price yet
            stay.due > 0 ? `${naira(stay.due)} to pay` : stay.owes ? "not paid yet" : "paid",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {stay.notes && <p className="text-sm text-gray-600">{stay.notes}</p>}
        {note && <p className="text-sm font-semibold text-red-700">{note}</p>}
      </div>
      <div className="flex max-w-full flex-wrap gap-2">{children}</div>
    </li>
  );
}

function Section({ title, hint, empty, children }) {
  if (!children.length && !empty) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <header className="border-b border-gray-200 px-4 py-3">
        <h3 className="text-base font-bold text-gray-900">{title}</h3>
        {hint && <p className="text-sm text-gray-600">{hint}</p>}
      </header>
      {children.length ? <ul className="divide-y divide-gray-100">{children}</ul> : <p className="px-4 py-4 text-sm text-gray-600">{empty}</p>}
    </section>
  );
}

export default function ReservationsScreen() {
  const desk = useHotelDesk();
  const { board, loadError, loading, busy, reload } = desk;
  useEffect(() => {
    reload();
  }, [reload]);

  const confirmButton = (stay) => (
    <Button look="main" disabled={busy} onClick={() => desk.confirmStay(stay)}>
      Confirm
    </Button>
  );
  const checkInButton = (stay) => (
    <Button look="main" disabled={busy} onClick={() => desk.arrive(stay)}>
      Check in
    </Button>
  );
  const payButton = (stay) =>
    stay.owes &&
    stay.roomId && (
      <Button look="pay" disabled={busy} onClick={() => desk.takePayment({ stayId: stay._id })}>
        Take payment
      </Button>
    );
  const datesButton = (stay) => (
    <Button disabled={busy} onClick={() => desk.changeDates(stay)}>
      Dates
    </Button>
  );
  const cancelButton = (stay, label = "Cancel") =>
    !(stay.settled > 0) && (
      <Button look="danger" disabled={busy} onClick={() => desk.cancelStay(stay)}>
        {label}
      </Button>
    );

  return (
    <div className="flex h-full min-h-0 flex-col bg-gray-50">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Reservations</h2>
          {board && <p className="text-sm text-gray-700">Guests leave by {timeText(board.checkOutTime)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {board?.isAdmin && (
            <Button disabled={busy} onClick={desk.changeCheckOutTime}>
              <FontAwesomeIcon icon={faClock} className="mr-2 h-4 w-4" />
              Check-out time
            </Button>
          )}
          <Button look="main" disabled={!board} onClick={desk.reserveRoom}>
            <FontAwesomeIcon icon={faCalendarPlus} className="mr-2 h-4 w-4" />
            Reserve a room
          </Button>
          <Button onClick={reload} disabled={loading} aria-label="Refresh" className="!px-3">
            <FontAwesomeIcon icon={faRotate} className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950">
          <FontAwesomeIcon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          <span>
            {loadError}
            {board ? " Showing the reservations as last loaded." : ""}
          </span>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {board ? (
          <>
            <Section title="Website requests" hint="Confirm or turn down. The guest gets an email.">
              {board.requests.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {confirmButton(stay)}
                  {cancelButton(stay, "Turn down")}
                </StayRow>
              ))}
            </Section>
            <Section title="Arriving today" empty="Nobody else is due today.">
              {board.arrivals.map((stay) => (
                <StayRow key={stay._id} stay={stay} note={stay.checkIn < board.today ? `Expected ${shortDay(stay.checkIn)}` : ""}>
                  {checkInButton(stay)}
                  {payButton(stay)}
                  {datesButton(stay)}
                  {cancelButton(stay)}
                </StayRow>
              ))}
            </Section>
            <Section title="Coming later" empty="No later reservations.">
              {board.upcoming.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {payButton(stay)}
                  {datesButton(stay)}
                  {cancelButton(stay)}
                </StayRow>
              ))}
            </Section>
            <Section title="Didn't arrive" hint="Their dates have passed and nobody checked them in.">
              {board.missed.map((stay) => (
                <StayRow key={stay._id} stay={stay}>
                  {datesButton(stay)}
                  {cancelButton(stay)}
                </StayRow>
              ))}
            </Section>
          </>
        ) : (
          !loadError && (
            <div className="flex h-40 items-center justify-center" aria-label="Loading">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-cyan-600 border-t-transparent" />
            </div>
          )
        )}
      </div>
    </div>
  );
}
