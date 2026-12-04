/**
 * BAKERY tab (Warehouse till only): bakery batch out to drivers and wholesale customers.
 *
 * - Send out: pick the driver / customer and the bread. Priced at cost; the bread
 *   leaves stock straight away.
 * - Out now: when they come back, record what was returned. Returned bread goes
 *   back into stock; what was sold (sent out − returned) is saved as a sale at cost.
 *   No money is taken at the till for it.
 * - Done today: batches closed or cancelled today.
 *
 * Needs a connection: stock and batch numbers are kept on the server.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBan,
  faBreadSlice,
  faCheck,
  faClock,
  faMinus,
  faPhone,
  faPlus,
  faRotate,
  faSearch,
  faStore,
  faTriangleExclamation,
  faTruck,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { useStaff } from "../../context/StaffContext";
import { showToast } from "../common/Toast";
import { showConfirm } from "../common/ConfirmDialog";

const RECIPIENT_LABELS = { driver: "Driver", wholesale: "Wholesale customer" };

const naira = (value) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 2 }).format(Number(value || 0));
const qty = (value) => Number(value || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const timeOf = (value) =>
  value ? new Date(value).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";
const dayOf = (dayKey, today) => {
  if (!dayKey || dayKey === today) return "Today";
  return new Date(`${dayKey}T12:00:00+01:00`).toLocaleDateString("en-NG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  });
};
const newRequestId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `batch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  }
  return data;
}

/** − / number / + for touch screens. */
function Stepper({ value, onChange, max, disabled, label }) {
  const current = toNumber(value);
  const set = (next) => {
    const bounded = Math.max(0, max !== undefined ? Math.min(max, next) : next);
    onChange(bounded ? String(bounded) : "");
  };
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        disabled={disabled || current <= 0}
        onClick={() => set(current - 1)}
        className="h-10 w-10 shrink-0 rounded-lg border border-gray-300 bg-white text-gray-700 active:scale-95 disabled:opacity-40"
        aria-label={`Less ${label}`}
      >
        <FontAwesomeIcon icon={faMinus} className="h-3.5 w-3.5" />
      </button>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        max={max}
        step="any"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") return onChange("");
          const number = Number(raw);
          if (!Number.isFinite(number) || number < 0) return undefined;
          return onChange(max !== undefined && number > max ? String(max) : raw);
        }}
        placeholder="0"
        aria-label={label}
        className="h-10 w-16 rounded-lg border border-gray-300 text-center text-base font-semibold focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
      />
      <button
        type="button"
        disabled={disabled || (max !== undefined && current >= max)}
        onClick={() => set(current + 1)}
        className="h-10 w-10 shrink-0 rounded-lg border border-gray-300 bg-white text-gray-700 active:scale-95 disabled:opacity-40"
        aria-label={`More ${label}`}
      >
        <FontAwesomeIcon icon={faPlus} className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function RecipientBadge({ type }) {
  const driver = type !== "wholesale";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${driver ? "bg-sky-100 text-sky-800" : "bg-violet-100 text-violet-800"}`}>
      <FontAwesomeIcon icon={driver ? faTruck : faStore} className="h-3 w-3" />
      {RECIPIENT_LABELS[type] || RECIPIENT_LABELS.driver}
    </span>
  );
}

/** Driver / customer: pick from recent people or the customer list, or type a new name. */
function RecipientPicker({ recipientType, setRecipientType, recipient, setRecipient, recents, customers }) {
  const [open, setOpen] = useState(false);
  const term = recipient.name.trim().toLowerCase();

  const suggestions = useMemo(() => {
    const fromRecent = recents
      .filter((person) => !term || person.name.toLowerCase().includes(term) || String(person.phone || "").includes(term))
      .map((person) => ({ ...person, source: "Recent" }));
    const recentNames = new Set(fromRecent.map((person) => person.name.trim().toLowerCase()));
    const fromCustomers = term
      ? customers
          .filter(
            (customer) =>
              (String(customer.name || "").toLowerCase().includes(term) || String(customer.phone || "").includes(term)) &&
              !recentNames.has(String(customer.name || "").trim().toLowerCase())
          )
          .slice(0, 6)
          .map((customer) => ({
            name: customer.name,
            phone: customer.phone || "",
            customerId: String(customer._id),
            recipientType: customer.type === "BULK_BUYER" ? "wholesale" : null,
            source: "Customer",
          }))
      : [];
    return [...fromRecent.slice(0, 6), ...fromCustomers];
  }, [recents, customers, term]);

  const pick = (person) => {
    setRecipient({ customerId: person.customerId || null, name: person.name, phone: person.phone || "" });
    if (person.recipientType) setRecipientType(person.recipientType);
    setOpen(false);
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        {["driver", "wholesale"].map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => setRecipientType(type)}
            className={`flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-3 text-sm font-semibold transition active:scale-[0.98] ${
              recipientType === type ? "border-amber-500 bg-amber-50 text-amber-900" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
            }`}
          >
            <FontAwesomeIcon icon={type === "driver" ? faTruck : faStore} className="h-4 w-4" />
            {RECIPIENT_LABELS[type]}
          </button>
        ))}
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">
        <div className="relative">
          <FontAwesomeIcon icon={faSearch} className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={recipient.name}
            onChange={(event) => {
              setRecipient({ customerId: null, name: event.target.value, phone: recipient.customerId ? "" : recipient.phone });
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder={recipientType === "driver" ? "Driver's name (pick or type)" : "Customer's name (pick or type)"}
            className="h-11 w-full rounded-lg border-2 border-gray-200 pl-10 pr-10 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
          />
          {recipient.name && (
            <button
              type="button"
              onClick={() => setRecipient({ customerId: null, name: "", phone: "" })}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100"
              aria-label="Clear name"
            >
              <FontAwesomeIcon icon={faXmark} className="h-4 w-4" />
            </button>
          )}
          {open && suggestions.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
              {suggestions.map((person) => (
                <li key={`${person.source}-${person.customerId || person.name}`}>
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick(person)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-amber-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-gray-900">{person.name}</span>
                      <span className="block truncate text-xs text-gray-500">{person.phone || "No phone"}</span>
                    </span>
                    <span className="shrink-0 text-xs text-gray-400">
                      {person.source === "Recent" ? RECIPIENT_LABELS[person.recipientType] || "Recent" : "Customer list"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="relative">
          <FontAwesomeIcon icon={faPhone} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
          <input
            value={recipient.phone}
            onChange={(event) => setRecipient({ ...recipient, phone: event.target.value })}
            disabled={Boolean(recipient.customerId)}
            inputMode="tel"
            placeholder="Phone (optional)"
            className="h-11 w-full rounded-lg border-2 border-gray-200 pl-9 pr-3 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:bg-gray-50 disabled:text-gray-500"
          />
        </div>
      </div>
      {recipient.customerId && (
        <p className="text-xs text-gray-500">
          <FontAwesomeIcon icon={faCheck} className="mr-1 h-3 w-3 text-emerald-600" />
          From the customer list.
        </p>
      )}
    </div>
  );
}

/** One batch still out, with the return form when it is being closed. */
function OutBatchCard({ batch, today, canCancel, busy, returning, setReturning, cancelling, setCancelling, onClose, onCancel }) {
  const isReturning = returning?.id === batch._id;
  const isCancelling = cancelling?.id === batch._id;
  const older = batch.dayKey !== today;
  const totalOut = batch.items.reduce((sum, item) => sum + Number(item.qtyOut || 0), 0);

  const rows = batch.items.map((item) => {
    const back = isReturning ? toNumber(returning.values[String(item.productId)]) : 0;
    const sold = Math.max(0, Number(item.qtyOut || 0) - back);
    return { item, back, sold, soldValue: sold * Number(item.unitCost || 0) };
  });
  const valueBack = rows.reduce((sum, row) => sum + row.back * Number(row.item.unitCost || 0), 0);
  const valueSold = Number(batch.valueOut || 0) - valueBack;
  const setReturned = (productId, value) =>
    setReturning((current) => ({ ...current, values: { ...current.values, [productId]: value } }));

  return (
    <li className={`rounded-xl border-2 bg-white p-4 shadow-sm ${isReturning ? "border-amber-400" : older ? "border-amber-200" : "border-gray-100"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-bold text-gray-900">{batch.customerName}</p>
            <RecipientBadge type={batch.recipientType} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
            <span className="font-mono font-semibold text-gray-700">{batch.batchNumber}</span>
            <span>
              <FontAwesomeIcon icon={faClock} className="mr-1 h-3 w-3" />
              <span className={older ? "font-semibold text-amber-700" : ""}>{dayOf(batch.dayKey, today)}</span> {timeOf(batch.sentAt)} · {batch.sentBy?.name || "Staff"}
            </span>
            {batch.customerPhone && <span>· {batch.customerPhone}</span>}
          </p>
        </div>
        <div className="ml-auto text-right">
          <p className="text-lg font-bold text-gray-900">{naira(batch.valueOut)}</p>
          <p className="text-xs text-gray-500">{qty(totalOut)} out at cost</p>
        </div>
      </div>

      {!isReturning ? (
        <>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {batch.items.map((item) => (
              <span key={String(item.productId)} className="rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700">
                {qty(item.qtyOut)} × {item.name}
              </span>
            ))}
          </div>
          {batch.notes && <p className="mt-2 text-xs italic text-gray-500">{batch.notes}</p>}

          {isCancelling ? (
            <div className="mt-3 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3">
              <p className="text-sm font-semibold text-red-800">Cancel this batch? All of it goes back into stock.</p>
              <input
                value={cancelling.reason}
                onChange={(event) => setCancelling({ ...cancelling, reason: event.target.value })}
                placeholder="Why? e.g. Sent by mistake"
                className="h-10 w-full rounded-lg border border-red-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-200"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCancelling(null)} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-gray-700">
                  Back
                </button>
                <button
                  type="button"
                  disabled={busy || !cancelling.reason.trim()}
                  onClick={() => onCancel(batch, cancelling.reason)}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  Cancel batch
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
              {canCancel ? (
                <button
                  type="button"
                  disabled={busy || Boolean(returning)}
                  onClick={() => setCancelling({ id: batch._id, reason: "" })}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40"
                >
                  <FontAwesomeIcon icon={faBan} className="h-3.5 w-3.5" /> Cancel
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={busy || Boolean(returning)}
                onClick={() => setReturning({ id: batch._id, values: {} })}
                className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-amber-600 active:scale-95 disabled:opacity-40"
              >
                Record return
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-gray-700">How many came back?</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReturning((current) => ({ ...current, values: {} }))}
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                None came back
              </button>
              <button
                type="button"
                onClick={() =>
                  setReturning((current) => ({
                    ...current,
                    values: Object.fromEntries(batch.items.map((item) => [String(item.productId), String(item.qtyOut)])),
                  }))
                }
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                All came back
              </button>
            </div>
          </div>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
            {rows.map(({ item, sold, soldValue }) => (
              <li key={String(item.productId)} className="grid grid-cols-1 items-center gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-gray-900">{item.name}</p>
                  <p className="text-xs text-gray-500">
                    Out {qty(item.qtyOut)} · {naira(item.unitCost)} each
                  </p>
                </div>
                <Stepper
                  label={`${item.name} returned`}
                  value={returning.values[String(item.productId)] ?? ""}
                  max={Number(item.qtyOut || 0)}
                  onChange={(value) => setReturned(String(item.productId), value)}
                />
                <div className="text-right sm:w-28">
                  <p className="text-sm font-bold text-emerald-700">{qty(sold)} sold</p>
                  <p className="text-xs text-gray-500">{naira(soldValue)}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-3 gap-2 rounded-lg bg-gray-50 p-3 text-center">
            <div>
              <p className="text-xs text-gray-500">Sent out</p>
              <p className="text-sm font-bold text-gray-900">{naira(batch.valueOut)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Returned</p>
              <p className="text-sm font-bold text-sky-700">{naira(valueBack)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Sold</p>
              <p className="text-base font-bold text-emerald-700">{naira(valueSold)}</p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReturning(null)} className="rounded-lg bg-gray-100 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-200">
              Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onClose(batch, rows, valueBack, valueSold)}
              className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 active:scale-95 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Close batch"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function DoneBatchCard({ batch, today }) {
  const cancelled = batch.status === "cancelled";
  return (
    <li className={`rounded-xl border bg-white p-4 ${cancelled ? "border-gray-200 opacity-75" : "border-emerald-100"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-bold text-gray-900">{batch.customerName}</p>
            <RecipientBadge type={batch.recipientType} />
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cancelled ? "bg-gray-200 text-gray-700" : "bg-emerald-100 text-emerald-800"}`}>
              {cancelled ? "Cancelled" : "Closed"}
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            <span className="font-mono font-semibold text-gray-700">{batch.batchNumber}</span> · sent {dayOf(batch.dayKey, today).toLowerCase()}{" "}
            {timeOf(batch.sentAt)} · {cancelled ? "cancelled" : "closed"} {timeOf(cancelled ? batch.cancelledAt : batch.closedAt)} by{" "}
            {(cancelled ? batch.cancelledBy?.name : batch.closedBy?.name) || "staff"}
          </p>
        </div>
        {!cancelled && (
          <div className="ml-auto text-right">
            <p className="text-lg font-bold text-emerald-700">{naira(batch.valueSold)}</p>
            <p className="text-xs text-gray-500">sold of {naira(batch.valueOut)}</p>
          </div>
        )}
      </div>
      {cancelled ? (
        <p className="mt-2 text-xs text-gray-600">All of it went back into stock{batch.cancelReason ? `: ${batch.cancelReason}` : "."}</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {batch.items.map((item) => (
            <li key={String(item.productId)} className="flex justify-between gap-3">
              <span className="min-w-0 truncate text-gray-800">{item.name}</span>
              <span className="shrink-0 text-xs text-gray-500">
                out {qty(item.qtyOut)} · back {qty(item.qtyReturned)} ·{" "}
                <span className="font-semibold text-emerald-700">sold {qty(Number(item.qtyOut || 0) - Number(item.qtyReturned || 0))}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function BakeryBatchScreen() {
  const { location, till } = useStaff();
  const [view, setView] = useState("send");
  const [data, setData] = useState(null);
  const [products, setProducts] = useState([]);
  const [productMessage, setProductMessage] = useState("");
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);

  const [recipientType, setRecipientType] = useState("driver");
  const [recipient, setRecipient] = useState({ customerId: null, name: "", phone: "" });
  const [quantities, setQuantities] = useState({});
  const [notes, setNotes] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [returning, setReturning] = useState(null); // { id, values: { productId: "3" } }
  const [cancelling, setCancelling] = useState(null); // { id, reason }
  const requestIdRef = useRef(null);

  const locationId = location?._id ? String(location._id) : "";

  useEffect(() => {
    const update = () => setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [batches, productList] = await Promise.all([
        api(`/api/bakery/batches?locationId=${encodeURIComponent(locationId)}`),
        api("/api/bakery/products"),
      ]);
      setData(batches);
      setProducts(productList.products || []);
      setProductMessage(productList.message || "");
      setLoadError("");
    } catch (error) {
      setLoadError(typeof navigator !== "undefined" && !navigator.onLine ? "You're offline. Batch out needs internet." : error.message);
    } finally {
      setLoading(false);
    }
    // The customer list only helps with picking names; it's fine if it fails.
    fetch("/api/customers")
      .then((response) => (response.ok ? response.json() : []))
      .then((list) => setCustomers(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [locationId]);

  useEffect(() => {
    load();
  }, [load]);

  const today = data?.today || "";
  const outBatches = data?.outBatches || [];
  const doneToday = data?.doneToday || [];
  const totals = data?.totals || {};

  const lines = useMemo(
    () => products.filter((product) => toNumber(quantities[product._id]) > 0).map((product) => ({ product, qty: toNumber(quantities[product._id]) })),
    [products, quantities]
  );
  const sendValue = lines.reduce((sum, line) => sum + line.qty * Number(line.product.costPrice || 0), 0);
  const sendCount = lines.reduce((sum, line) => sum + line.qty, 0);
  const shownProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    return term ? products.filter((product) => product.name.toLowerCase().includes(term)) : products;
  }, [products, productSearch]);

  const resetSendForm = () => {
    setRecipient({ customerId: null, name: "", phone: "" });
    setQuantities({});
    setNotes("");
    setProductSearch("");
    requestIdRef.current = null;
  };

  const run = async (work) => {
    if (busy) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      showToast("You're offline. Batch out needs internet.", "warning");
      return;
    }
    setBusy(true);
    try {
      await work();
    } catch (error) {
      showToast(error.message || "Couldn't save. Please try again.", "error", 4500);
    } finally {
      setBusy(false);
    }
  };

  const sendOut = () =>
    run(async () => {
      const name = recipient.name.trim();
      if (!name) {
        showToast(recipientType === "driver" ? "Enter the driver's name." : "Pick or enter the customer.", "warning");
        return;
      }
      if (!lines.length) {
        showToast("Add at least one product.", "warning");
        return;
      }
      const short = lines.filter((line) => line.qty > Number(line.product.quantity || 0));
      const noCost = lines.filter((line) => !Number(line.product.costPrice || 0));
      const warnings = [
        short.length ? `More than the stock shows: ${short.map((line) => `${line.product.name} (${qty(line.product.quantity)} in stock)`).join(", ")}.` : "",
        noCost.length ? `No cost price, so counted as ₦0: ${noCost.map((line) => line.product.name).join(", ")}.` : "",
      ].filter(Boolean);
      const ok = await showConfirm(
        `${qty(sendCount)} items, ${naira(sendValue)} at cost, to ${name}. The bread leaves stock now.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
        { title: `Send out to ${name}?`, confirmLabel: "Send out" }
      );
      if (!ok) return;

      if (!requestIdRef.current) requestIdRef.current = newRequestId();
      const result = await api("/api/bakery/batches", {
        method: "POST",
        body: JSON.stringify({
          locationId,
          tillId: till?._id || null,
          recipientType,
          customerId: recipient.customerId,
          customerName: name,
          customerPhone: recipient.phone,
          items: lines.map((line) => ({ productId: line.product._id, qty: line.qty })),
          notes,
          clientRequestId: requestIdRef.current,
        }),
      });
      resetSendForm();
      showToast(`${result.batch?.batchNumber || "Batch"} sent out to ${name}.`, "success", 4000);
      setView("out");
      await load();
    });

  const closeBatch = (batch, rows, valueBack, valueSold) =>
    run(async () => {
      const ok = await showConfirm(
        `Returned: ${naira(valueBack)} goes back into stock. Sold: ${naira(valueSold)} is recorded for ${batch.customerName} at cost. No money is taken at the till for it.`,
        { title: `Close ${batch.batchNumber}?`, confirmLabel: "Close batch" }
      );
      if (!ok) return;
      await api("/api/bakery/batches", {
        method: "PUT",
        body: JSON.stringify({
          id: batch._id,
          action: "close",
          locationId,
          returns: rows.map((row) => ({ productId: String(row.item.productId), qtyReturned: row.back })),
        }),
      });
      setReturning(null);
      showToast(`${batch.batchNumber} closed. ${naira(valueSold)} sold.`, "success", 4000);
      await load();
    });

  const cancelBatch = (batch, reason) =>
    run(async () => {
      const ok = await showConfirm(`All of ${batch.batchNumber} goes back into stock and nothing is sold.`, {
        title: `Cancel ${batch.batchNumber}?`,
        confirmLabel: "Cancel batch",
        cancelLabel: "Keep it",
        variant: "danger",
      });
      if (!ok) return;
      await api("/api/bakery/batches", {
        method: "PUT",
        body: JSON.stringify({ id: batch._id, action: "cancel", reason, locationId }),
      });
      setCancelling(null);
      showToast(`${batch.batchNumber} cancelled. It's all back in stock.`, "success", 4000);
      await load();
    });

  const views = [
    { key: "send", label: "Send out" },
    { key: "out", label: "Out now", count: outBatches.length },
    { key: "done", label: "Done today", count: doneToday.length },
  ];

  return (
    <div className="flex h-full flex-col bg-gray-50">
      <div className="border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FontAwesomeIcon icon={faBreadSlice} className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Bakery batch out</h2>
              <p className="text-xs text-gray-500">
                {data?.location?.name || location?.name || "Warehouse"} · drivers and wholesale customers · at cost price
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faRotate} className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1">
          {views.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setView(entry.key)}
              className={`whitespace-nowrap rounded-md px-1.5 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm ${view === entry.key ? "bg-white text-gray-900 shadow" : "text-gray-600 hover:text-gray-900"}`}
            >
              {entry.label}
              {entry.count > 0 && (
                <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs ${entry.key === "out" ? "bg-amber-500 text-white" : "bg-gray-200 text-gray-700"}`}>
                  {entry.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {!online && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <FontAwesomeIcon icon={faTriangleExclamation} className="h-4 w-4" />
          You&apos;re offline. Batch out needs internet: stock and batch numbers are kept on the server.
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {loading && !data ? (
          <div className="flex h-40 items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          </div>
        ) : loadError && !data ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{loadError}</div>
        ) : view === "send" ? (
          <div className="mx-auto max-w-3xl space-y-4 pb-4">
            <section className="rounded-xl bg-white p-4 shadow-sm">
              <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-gray-500">1. Who is taking it?</h3>
              <RecipientPicker
                recipientType={recipientType}
                setRecipientType={setRecipientType}
                recipient={recipient}
                setRecipient={setRecipient}
                recents={data?.recipients || []}
                customers={customers}
              />
            </section>

            <section className="rounded-xl bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold uppercase tracking-wide text-gray-500">2. What&apos;s going out?</h3>
                {products.length > 8 && (
                  <div className="relative">
                    <FontAwesomeIcon icon={faSearch} className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                    <input
                      value={productSearch}
                      onChange={(event) => setProductSearch(event.target.value)}
                      placeholder="Find bread"
                      className="h-9 w-44 rounded-lg border border-gray-200 pl-8 pr-2 text-sm focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>
              {products.length === 0 ? (
                <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">{productMessage || "No bakery products yet."}</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {shownProducts.map((product) => {
                    const amount = toNumber(quantities[product._id]);
                    const short = amount > Number(product.quantity || 0);
                    return (
                      <li
                        key={product._id}
                        className={`flex flex-wrap items-center justify-between gap-3 px-2 py-2.5 ${amount ? "rounded-lg bg-amber-50" : ""}`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-gray-900">{product.name}</p>
                          <p className="text-xs text-gray-500">
                            <span className={product.costPrice ? "" : "font-semibold text-amber-700"}>
                              {product.costPrice ? `Cost ${naira(product.costPrice)}` : "No cost price"}
                            </span>{" "}
                            · <span className={short ? "font-semibold text-red-600" : ""}>{qty(product.quantity)} in stock</span>
                            {amount > 0 && <span className="font-semibold text-gray-700"> · {naira(amount * Number(product.costPrice || 0))}</span>}
                          </p>
                        </div>
                        <Stepper
                          label={product.name}
                          value={quantities[product._id] ?? ""}
                          onChange={(value) => setQuantities((current) => ({ ...current, [product._id]: value }))}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="sticky bottom-0 rounded-xl border border-amber-200 bg-white p-4 shadow-lg">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <span className="text-sm text-gray-600">
                  {qty(sendCount)} item{sendCount === 1 ? "" : "s"} · value at cost
                </span>
                <span className="text-2xl font-bold text-gray-900">{naira(sendValue)}</span>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Notes (optional), e.g. route"
                  className="h-12 flex-1 rounded-lg border-2 border-gray-200 px-3 text-sm focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={sendOut}
                  disabled={busy || !online || !lines.length || !recipient.name.trim()}
                  className="h-12 rounded-lg bg-amber-500 px-6 text-base font-bold text-white shadow-sm hover:bg-amber-600 active:scale-95 disabled:cursor-not-allowed disabled:bg-gray-300"
                >
                  {busy ? "Sending…" : "Send out batch"}
                </button>
              </div>
            </section>
          </div>
        ) : view === "out" ? (
          <div className="mx-auto max-w-3xl space-y-3">
            <p className="text-sm text-gray-600">
              {totals.outCount ? (
                <>
                  <strong>{totals.outCount}</strong> batch{totals.outCount === 1 ? "" : "es"} out · {naira(totals.outValue)} at cost. Record the return when they come back.
                </>
              ) : (
                "Nothing is out right now."
              )}
            </p>
            {outBatches.length > 0 && (
              <ul className="space-y-3">
                {outBatches.map((batch) => (
                  <OutBatchCard
                    key={batch._id}
                    batch={batch}
                    today={today}
                    canCancel={Boolean(data?.canCancel)}
                    busy={busy}
                    returning={returning}
                    setReturning={setReturning}
                    cancelling={cancelling}
                    setCancelling={setCancelling}
                    onClose={closeBatch}
                    onCancel={cancelBatch}
                  />
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-white p-3 shadow-sm">
                <p className="text-xs text-gray-500">Closed today</p>
                <p className="text-lg font-bold text-gray-900">{totals.closedCount || 0}</p>
              </div>
              <div className="rounded-xl bg-white p-3 shadow-sm">
                <p className="text-xs text-gray-500">Sold</p>
                <p className="text-lg font-bold text-emerald-700">{naira(totals.soldValue)}</p>
              </div>
              <div className="rounded-xl bg-white p-3 shadow-sm">
                <p className="text-xs text-gray-500">Returned</p>
                <p className="text-lg font-bold text-sky-700">{naira(totals.returnedValue)}</p>
              </div>
            </div>
            {doneToday.length === 0 ? (
              <p className="text-sm text-gray-500">No batches closed today yet.</p>
            ) : (
              <ul className="space-y-3">
                {doneToday.map((batch) => (
                  <DoneBatchCard key={batch._id} batch={batch} today={today} />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
