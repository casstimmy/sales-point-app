/**
 * BAKERY tab (Warehouse till only): bakery batch out to sales staff and wholesale customers.
 *
 * - Send out: the baking batches the baker recorded in the inventory app (last week), with
 *   what is left of each. Tap the bread to add it to the batch on the right, pick who is
 *   taking it (a bakery sales person or a wholesale customer), send. At cost price; the bread
 *   leaves stock straight away.
 * - Out now: when they come back, record what was returned. Returned bread goes back into
 *   stock; what was sold (sent out − returned) is saved as a sale at cost. No money is taken
 *   at the till for it.
 * - Done today: batches closed or cancelled today.
 *
 * On wide screens the batch (or today's figures) shows in the till's right-hand panel, where
 * the cart normally is (#bakery-side-panel, see POSLayout); on narrow screens it shows below.
 * Needs a connection: stock and batch numbers are kept on the server.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBan,
  faBreadSlice,
  faCheck,
  faClock,
  faMinus,
  faPlus,
  faRotate,
  faSearch,
  faStore,
  faTriangleExclamation,
  faTruck,
  faUser,
  faUserPlus,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { useStaff } from "../../context/StaffContext";
import { showToast } from "../common/Toast";
import { showConfirm } from "../common/ConfirmDialog";

const RECIPIENTS = {
  staff: { label: "Sales person", icon: faUser, style: "bg-sky-100 text-sky-800" },
  wholesale: { label: "Wholesale", icon: faStore, style: "bg-violet-100 text-violet-800" },
  driver: { label: "Driver", icon: faTruck, style: "bg-gray-100 text-gray-700" },
};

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
const lineKey = (productionId, productId) => `${productionId || ""}:${productId}`;
const plural = (count, word, many = `${word}s`) => `${qty(count)} ${Number(count) === 1 ? word : many}`;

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
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={disabled || current <= 0}
        onClick={() => set(current - 1)}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 active:scale-95 disabled:opacity-30"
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
        className="h-10 w-14 rounded-lg border border-gray-300 text-center text-base font-semibold tabular-nums focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:bg-gray-50"
      />
      <button
        type="button"
        disabled={disabled || (max !== undefined && current >= max)}
        onClick={() => set(current + 1)}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 active:scale-95 disabled:opacity-30"
        aria-label={`More ${label}`}
      >
        <FontAwesomeIcon icon={faPlus} className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function RecipientBadge({ type }) {
  const recipient = RECIPIENTS[type] || RECIPIENTS.driver;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${recipient.style}`}>
      <FontAwesomeIcon icon={recipient.icon} className="h-3 w-3" />
      {recipient.label}
    </span>
  );
}

function BatchTag({ children, muted }) {
  return (
    <span className={`inline-block rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ${muted ? "bg-gray-100 text-gray-600" : "bg-amber-100 text-amber-800"}`}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ send out: baking batches */

/** One baking batch and what is left of it, with steppers to add its bread to the batch. */
function ProductionCard({ production, today, picks, setPick }) {
  const picked = production.lines.reduce((sum, line) => sum + toNumber(picks[lineKey(production._id, line.productId)]), 0);
  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-gray-100 bg-amber-50/60 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <BatchTag>{production.batchNumber}</BatchTag>
          <span className="text-xs text-gray-600">
            <FontAwesomeIcon icon={faClock} className="mr-1 h-3 w-3 text-gray-400" />
            Baked {dayOf(production.dayKey, today).toLowerCase()} {timeOf(production.createdAt)}
            {production.recordedBy ? ` · ${production.recordedBy}` : ""}
          </span>
        </div>
        <span className="text-xs font-semibold text-gray-700">
          {qty(production.left)} of {qty(production.baked)} left{picked > 0 ? ` · ${qty(picked)} in this batch` : ""}
        </span>
      </header>
      <div className="hidden grid-cols-[minmax(0,1fr)_4rem_4rem_auto] items-center gap-x-3 px-4 pt-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400 sm:grid">
        <span>Bread</span>
        <span className="text-right">Baked</span>
        <span className="text-right">Left</span>
        <span className="w-36 text-center">Send</span>
      </div>
      <ul className="divide-y divide-gray-100">
        {production.lines.map((line) => {
          const key = lineKey(production._id, line.productId);
          const amount = toNumber(picks[key]);
          const done = line.left <= 0;
          return (
            <li
              key={key}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 sm:grid-cols-[minmax(0,1fr)_4rem_4rem_auto] ${amount ? "bg-amber-50" : ""} ${done ? "opacity-50" : ""}`}
            >
              <div className="min-w-0">
                <p className="truncate font-semibold text-gray-900">{line.name}</p>
                <p className="truncate text-xs text-gray-500">
                  {line.unitCost ? `${naira(line.unitCost)} each` : <span className="font-semibold text-amber-700">No cost price</span>}
                  {line.stillOut > 0 ? ` · ${qty(line.stillOut)} out now` : ""}
                </p>
                {/* Narrow screens: the figures go under the name */}
                <p className="text-xs text-gray-600 sm:hidden">
                  Baked {qty(line.baked)} · <span className="font-semibold text-gray-900">{qty(line.left)} left</span>
                </p>
              </div>
              <span className="hidden text-right text-sm tabular-nums text-gray-600 sm:block">{qty(line.baked)}</span>
              <span className={`hidden text-right text-sm font-semibold tabular-nums sm:block ${done ? "text-gray-400" : "text-gray-900"}`}>{qty(line.left)}</span>
              {done ? (
                <span className="w-36 text-center text-xs font-semibold text-gray-400">All gone</span>
              ) : (
                <Stepper label={`${line.name} from ${production.batchNumber}`} value={picks[key] ?? ""} max={line.left} onChange={(value) => setPick(key, value)} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ send out: the batch panel */

/** Bakery sales staff to pick from. */
function StaffChooser({ staff, value, onChange }) {
  if (!staff.length) {
    return (
      <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-3 text-xs text-gray-600">
        No bakery sales staff yet. In the inventory app, open Staff and switch on <strong>Bakery</strong> for the people who take
        bread out.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      {staff.map((member) => {
        const selected = value === member._id;
        return (
          <button
            key={member._id}
            type="button"
            onClick={() => onChange(selected ? "" : member._id)}
            className={`flex min-w-0 items-center gap-2 rounded-lg border-2 px-2.5 py-2 text-left transition active:scale-[0.98] ${
              selected ? "border-amber-500 bg-amber-50" : "border-gray-200 bg-white hover:border-gray-300"
            }`}
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                selected ? "bg-amber-500 text-white" : "bg-gray-100 text-gray-600"
              }`}
            >
              {selected ? <FontAwesomeIcon icon={faCheck} className="h-3.5 w-3.5" /> : String(member.name || "?").charAt(0).toUpperCase()}
            </span>
            <span className="min-w-0 truncate text-sm font-semibold text-gray-900">{member.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Wholesale customer: search the customer list, or add a new customer on the spot. */
function CustomerChooser({ customers, recentCustomers, value, onChange, onCreated }) {
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: "", phone: "" });
  const [saving, setSaving] = useState(false);

  const selected = value ? customers.find((customer) => String(customer._id) === value) || recentCustomers.find((entry) => entry.customerId === value) : null;

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    const recentIds = new Set(recentCustomers.map((entry) => entry.customerId));
    const list = term
      ? customers.filter((customer) => String(customer.name || "").toLowerCase().includes(term) || String(customer.phone || "").includes(term))
      : [
          ...recentCustomers.map((entry) => customers.find((customer) => String(customer._id) === entry.customerId) || { _id: entry.customerId, name: entry.name, phone: entry.phone }),
          ...customers.filter((customer) => customer.type === "BULK_BUYER" && !recentIds.has(String(customer._id))),
        ];
    return list.slice(0, 8);
  }, [customers, recentCustomers, search]);

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border-2 border-amber-500 bg-amber-50 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{selected.name}</p>
          <p className="truncate text-xs text-gray-500">{selected.phone || "No phone"}</p>
        </div>
        <button type="button" onClick={() => onChange("")} className="shrink-0 text-xs font-semibold text-amber-800 hover:underline">
          Change
        </button>
      </div>
    );
  }

  if (adding) {
    const save = async () => {
      if (!draft.name.trim() || saving) return;
      setSaving(true);
      try {
        const response = await fetch("/api/customers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // A regular customer: any staff member may add one (bulk buyer is for managers to set)
          body: JSON.stringify({ name: draft.name.trim(), phone: draft.phone.trim(), type: "REGULAR" }),
        });
        const created = await response.json().catch(() => ({}));
        if (!response.ok || !created?._id) throw new Error(created?.message || "Couldn't add the customer.");
        onCreated(created);
        onChange(String(created._id));
        setAdding(false);
        setDraft({ name: "", phone: "" });
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        setSaving(false);
      }
    };
    return (
      <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <p className="text-xs font-semibold text-gray-700">New wholesale customer</p>
        <input
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          placeholder="Name"
          className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-amber-500 focus:outline-none"
        />
        <input
          value={draft.phone}
          onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
          inputMode="tel"
          placeholder="Phone (optional)"
          className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-amber-500 focus:outline-none"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setAdding(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-100">
            Back
          </button>
          <button
            type="button"
            disabled={!draft.name.trim() || saving}
            onClick={save}
            className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-white hover:bg-amber-600 disabled:opacity-50"
          >
            {saving ? "Adding…" : "Add customer"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <FontAwesomeIcon icon={faSearch} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search customers by name or phone"
          className="h-10 w-full rounded-lg border border-gray-300 pl-9 pr-3 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
        />
      </div>
      {matches.length > 0 ? (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">
          {matches.map((customer) => (
            <li key={String(customer._id)}>
              <button
                type="button"
                onClick={() => onChange(String(customer._id))}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-amber-50"
              >
                <span className="min-w-0 truncate text-sm font-semibold text-gray-900">{customer.name}</span>
                <span className="shrink-0 text-xs text-gray-500">{customer.phone || ""}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-1 text-xs text-gray-500">{search.trim() ? "No customer matches that." : "Search for the customer."}</p>
      )}
      <button
        type="button"
        onClick={() => {
          setDraft({ name: search.trim(), phone: "" });
          setAdding(true);
        }}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 hover:text-amber-800"
      >
        <FontAwesomeIcon icon={faUserPlus} className="h-3.5 w-3.5" /> New customer
      </button>
    </div>
  );
}

function PanelSection({ title, children, className = "" }) {
  return (
    <section className={`border-b border-gray-100 px-4 py-3 ${className}`}>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

/** The batch being sent out: who takes it, the bread, the total, Send. */
function SendPanel({ data, customers, setCustomers, recipient, setRecipient, lines, removeLine, notes, setNotes, busy, online, onSend }) {
  const count = lines.reduce((sum, line) => sum + line.qty, 0);
  const value = lines.reduce((sum, line) => sum + line.qty * Number(line.unitCost || 0), 0);
  const ready = (recipient.type === "staff" ? recipient.staffId : recipient.customerId) && lines.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PanelSection title="1. Who is taking it?">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
            {["staff", "wholesale"].map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setRecipient({ type, staffId: "", customerId: "" })}
                className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-sm font-semibold transition ${
                  recipient.type === type ? "bg-white text-gray-900 shadow" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                <FontAwesomeIcon icon={RECIPIENTS[type].icon} className="h-3.5 w-3.5" />
                {type === "staff" ? "Sales staff" : "Wholesale"}
              </button>
            ))}
          </div>
          {recipient.type === "staff" ? (
            <StaffChooser staff={data?.staff || []} value={recipient.staffId} onChange={(staffId) => setRecipient({ ...recipient, staffId })} />
          ) : (
            <CustomerChooser
              customers={customers}
              recentCustomers={data?.recentCustomers || []}
              value={recipient.customerId}
              onChange={(customerId) => setRecipient({ ...recipient, customerId })}
              onCreated={(customer) => setCustomers((current) => [customer, ...current])}
            />
          )}
        </PanelSection>

        <PanelSection title={`2. In this batch${lines.length ? ` (${lines.length})` : ""}`}>
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 px-3 py-4 text-center text-sm text-gray-500">
              Tap <FontAwesomeIcon icon={faPlus} className="mx-0.5 h-3 w-3" /> on the baked bread to add it.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {lines.map((line) => (
                <li key={line.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 rounded-lg bg-gray-50 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900">
                      {qty(line.qty)} × {line.name}
                    </p>
                    <p className="truncate text-xs text-gray-500">from {line.productionNumber}</p>
                  </div>
                  <span className="text-right text-sm font-semibold tabular-nums text-gray-800">{naira(line.qty * Number(line.unitCost || 0))}</span>
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 hover:bg-red-50 hover:text-red-600"
                    aria-label={`Remove ${line.name}`}
                  >
                    <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Notes (optional), e.g. route"
            className="mt-3 h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-amber-500 focus:outline-none"
          />
        </PanelSection>
      </div>

      <footer className="shrink-0 border-t border-gray-200 bg-white px-4 py-3">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <span className="text-sm text-gray-600">{plural(count, "item")} · at cost</span>
          <span className="text-2xl font-bold tabular-nums text-gray-900">{naira(value)}</span>
        </div>
        <button
          type="button"
          onClick={onSend}
          disabled={busy || !online || !ready}
          className="h-12 w-full rounded-lg bg-amber-500 text-base font-bold text-white shadow-sm hover:bg-amber-600 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          {busy ? "Sending…" : "Send out batch"}
        </button>
      </footer>
    </div>
  );
}

/** Today at a glance (right-hand panel on the Out now / Done today views). */
function TodayPanel({ data }) {
  const figures = data?.todayFigures || {};
  const totals = data?.totals || {};
  const rows = [
    { label: "Baked today", value: naira(figures.bakedValue), hint: `${plural(figures.bakedQty, "item")} in ${plural(figures.bakingBatches, "baking batch", "baking batches")}` },
    { label: "Sent out today", value: naira(figures.sentValue), hint: `${plural(figures.sentQty, "item")} in ${plural(figures.batchesSent, "batch", "batches")}` },
    { label: "Out now", value: naira(totals.outValue), hint: `${plural(totals.outCount, "batch", "batches")} not back yet`, tone: "text-amber-700" },
    { label: "Sold today", value: naira(totals.soldValue), hint: `${plural(totals.closedCount, "batch", "batches")} closed`, tone: "text-emerald-700" },
    { label: "Returned today", value: naira(totals.returnedValue), hint: "Back in stock", tone: "text-sky-700" },
    { label: "Left to send", value: plural(figures.leftQty, "item"), hint: "From the last week's baking" },
  ];
  return (
    <div className="h-full overflow-y-auto bg-white px-4 py-3">
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-500">Today at the bakery</h3>
      <dl className="divide-y divide-gray-100">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 py-2.5">
            <dt className="min-w-0">
              <span className="block text-sm font-semibold text-gray-800">{row.label}</span>
              <span className="block text-xs text-gray-500">{row.hint}</span>
            </dt>
            <dd className={`shrink-0 text-right text-base font-bold tabular-nums ${row.tone || "text-gray-900"}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ------------------------------------------------------------------ out now / done today */

function BatchItems({ items }) {
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {items.map((item) => (
        <span key={lineKey(item.productionId, item.productId)} className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700">
          {qty(item.qtyOut)} × {item.name}
          {item.productionNumber && <span className="font-mono text-[10px] text-gray-500">{item.productionNumber}</span>}
        </span>
      ))}
    </div>
  );
}

function BatchHeader({ batch, today, right }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="truncate text-base font-bold text-gray-900">{batch.customerName}</p>
          <RecipientBadge type={batch.recipientType} />
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
          <BatchTag muted>{batch.batchNumber}</BatchTag>
          <span>
            <FontAwesomeIcon icon={faClock} className="mr-1 h-3 w-3" />
            <span className={batch.dayKey !== today ? "font-semibold text-amber-700" : ""}>{dayOf(batch.dayKey, today)}</span> {timeOf(batch.sentAt)} ·{" "}
            {batch.sentBy?.name || "Staff"}
          </span>
          {batch.customerPhone && <span>· {batch.customerPhone}</span>}
        </p>
      </div>
      <div className="text-right">{right}</div>
    </div>
  );
}

/** One batch still out, with the return form when it is being closed. */
function OutBatchCard({ batch, today, canCancel, busy, returning, setReturning, cancelling, setCancelling, onClose, onCancel }) {
  const isReturning = returning?.id === batch._id;
  const isCancelling = cancelling?.id === batch._id;
  const totalOut = batch.items.reduce((sum, item) => sum + Number(item.qtyOut || 0), 0);

  const rows = batch.items.map((item) => {
    const key = lineKey(item.productionId, item.productId);
    const back = isReturning ? toNumber(returning.values[key]) : 0;
    const sold = Math.max(0, Number(item.qtyOut || 0) - back);
    return { item, key, back, sold, soldValue: sold * Number(item.unitCost || 0) };
  });
  const valueBack = rows.reduce((sum, row) => sum + row.back * Number(row.item.unitCost || 0), 0);
  const valueSold = Number(batch.valueOut || 0) - valueBack;
  const setReturned = (key, value) => setReturning((current) => ({ ...current, values: { ...current.values, [key]: value } }));

  return (
    <li className={`rounded-xl border-2 bg-white p-4 shadow-sm ${isReturning ? "border-amber-400" : batch.dayKey !== today ? "border-amber-200" : "border-gray-100"}`}>
      <BatchHeader
        batch={batch}
        today={today}
        right={
          <>
            <p className="text-lg font-bold tabular-nums text-gray-900">{naira(batch.valueOut)}</p>
            <p className="text-xs text-gray-500">{plural(totalOut, "item")} at cost</p>
          </>
        }
      />

      {!isReturning ? (
        <>
          <BatchItems items={batch.items} />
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
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-3">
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
                    values: Object.fromEntries(rows.map((row) => [row.key, String(row.item.qtyOut)])),
                  }))
                }
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                All came back
              </button>
            </div>
          </div>
          <div className="overflow-hidden rounded-lg border border-gray-100">
            <div className="hidden grid-cols-[minmax(0,1fr)_3.5rem_auto_6.5rem] items-center gap-x-3 bg-gray-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400 sm:grid">
              <span>Bread</span>
              <span className="text-right">Out</span>
              <span className="w-36 text-center">Came back</span>
              <span className="text-right">Sold</span>
            </div>
            <ul className="divide-y divide-gray-100">
              {rows.map(({ item, key, sold, soldValue }) => (
                <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_3.5rem_auto_6.5rem]">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900">{item.name}</p>
                    <p className="truncate text-xs text-gray-500">
                      {naira(item.unitCost)} each{item.productionNumber ? ` · ${item.productionNumber}` : ""}
                    </p>
                    {/* Narrow screens: the figures go under the name */}
                    <p className="text-xs text-gray-600 sm:hidden">
                      Out {qty(item.qtyOut)} · <span className="font-semibold text-emerald-700">{qty(sold)} sold</span> ({naira(soldValue)})
                    </p>
                  </div>
                  <span className="hidden text-right text-sm tabular-nums text-gray-700 sm:block">{qty(item.qtyOut)}</span>
                  <Stepper label={`${item.name} returned`} value={returning.values[key] ?? ""} max={Number(item.qtyOut || 0)} onChange={(value) => setReturned(key, value)} />
                  <div className="hidden text-right sm:block">
                    <p className="text-sm font-bold tabular-nums text-emerald-700">{qty(sold)}</p>
                    <p className="text-xs tabular-nums text-gray-500">{naira(soldValue)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <dl className="grid grid-cols-3 gap-2 rounded-lg bg-gray-50 p-3 text-center">
            <div>
              <dt className="text-xs text-gray-500">Sent out</dt>
              <dd className="text-sm font-bold tabular-nums text-gray-900">{naira(batch.valueOut)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Came back</dt>
              <dd className="text-sm font-bold tabular-nums text-sky-700">{naira(valueBack)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Sold</dt>
              <dd className="text-sm font-bold tabular-nums text-emerald-700">{naira(valueSold)}</dd>
            </div>
          </dl>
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
      <BatchHeader
        batch={batch}
        today={today}
        right={
          cancelled ? (
            <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold text-gray-700">Cancelled</span>
          ) : (
            <>
              <p className="text-lg font-bold tabular-nums text-emerald-700">{naira(batch.valueSold)}</p>
              <p className="text-xs text-gray-500">sold of {naira(batch.valueOut)}</p>
            </>
          )
        }
      />
      <p className="mt-1 text-xs text-gray-500">
        {cancelled ? "Cancelled" : "Closed"} {timeOf(cancelled ? batch.cancelledAt : batch.closedAt)} by{" "}
        {(cancelled ? batch.cancelledBy?.name : batch.closedBy?.name) || "staff"}
      </p>
      {cancelled ? (
        <p className="mt-2 text-xs text-gray-600">All of it went back into stock{batch.cancelReason ? `: ${batch.cancelReason}` : "."}</p>
      ) : (
        <div className="mt-2 overflow-hidden rounded-lg border border-gray-100">
          <div className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3rem] gap-x-3 bg-gray-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
            <span>Bread</span>
            <span className="text-right">Out</span>
            <span className="text-right">Back</span>
            <span className="text-right">Sold</span>
          </div>
          <ul className="divide-y divide-gray-100 text-sm">
            {batch.items.map((item) => (
              <li key={lineKey(item.productionId, item.productId)} className="grid grid-cols-[minmax(0,1fr)_3rem_3rem_3rem] items-center gap-x-3 px-3 py-1.5">
                <span className="min-w-0 truncate text-gray-800">
                  {item.name}
                  {item.productionNumber && <span className="ml-1.5 font-mono text-[10px] text-gray-400">{item.productionNumber}</span>}
                </span>
                <span className="text-right tabular-nums text-gray-600">{qty(item.qtyOut)}</span>
                <span className="text-right tabular-nums text-sky-700">{qty(item.qtyReturned)}</span>
                <span className="text-right font-semibold tabular-nums text-emerald-700">{qty(Number(item.qtyOut || 0) - Number(item.qtyReturned || 0))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ screen */

/** The till's right-hand panel on wide screens (see POSLayout), or null on narrow ones. */
function useSidePanel() {
  const [target, setTarget] = useState(null);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setTarget(query.matches ? document.getElementById("bakery-side-panel") : null);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return target;
}

export default function BakeryBatchScreen() {
  const { location, till } = useStaff();
  const sidePanel = useSidePanel();
  const [view, setView] = useState("send");
  const [data, setData] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);

  const [recipient, setRecipient] = useState({ type: "staff", staffId: "", customerId: "" });
  const [picks, setPicks] = useState({}); // { "productionId:productId": "3" }
  const [notes, setNotes] = useState("");
  const [returning, setReturning] = useState(null); // { id, values: { lineKey: "3" } }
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
      setData(await api(`/api/bakery/batches?locationId=${encodeURIComponent(locationId)}`));
      setLoadError("");
    } catch (error) {
      setLoadError(typeof navigator !== "undefined" && !navigator.onLine ? "You're offline. Batch out needs internet." : error.message);
    } finally {
      setLoading(false);
    }
    // The customer list is for wholesale customers; it's fine if it fails.
    fetch("/api/customers")
      .then((response) => (response.ok ? response.json() : []))
      .then((list) => setCustomers(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [locationId]);

  useEffect(() => {
    load();
  }, [load]);

  const today = data?.today || "";
  const productions = useMemo(() => data?.productions || [], [data]);
  const openProductions = productions.filter((entry) => entry.left > 0);
  const outBatches = data?.outBatches || [];
  const doneToday = data?.doneToday || [];
  const totals = data?.totals || {};

  // The lines picked, with what they are (from the baking batches as last loaded)
  const lines = useMemo(() => {
    const list = [];
    for (const production of productions) {
      for (const line of production.lines) {
        const key = lineKey(production._id, line.productId);
        const amount = Math.min(toNumber(picks[key]), line.left);
        if (amount > 0) {
          list.push({ key, productionId: production._id, productionNumber: production.batchNumber, productId: line.productId, name: line.name, unitCost: line.unitCost, qty: amount });
        }
      }
    }
    return list;
  }, [productions, picks]);

  const setPick = (key, value) => setPicks((current) => ({ ...current, [key]: value }));
  const removeLine = (key) => setPicks((current) => ({ ...current, [key]: "" }));

  const recipientName = () => {
    if (recipient.type === "staff") return (data?.staff || []).find((member) => member._id === recipient.staffId)?.name || "";
    const fromList = customers.find((customer) => String(customer._id) === recipient.customerId);
    return fromList?.name || (data?.recentCustomers || []).find((entry) => entry.customerId === recipient.customerId)?.name || "";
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
      showToast(error.message || "Couldn't save. Please try again.", "error", 5000);
      // Figures may have moved (someone else sent bread out): show the latest
      load();
    } finally {
      setBusy(false);
    }
  };

  const sendOut = () =>
    run(async () => {
      const name = recipientName();
      if (!name) {
        showToast(recipient.type === "staff" ? "Pick the sales person." : "Pick the wholesale customer.", "warning");
        return;
      }
      if (!lines.length) {
        showToast("Add bread from a baking batch.", "warning");
        return;
      }
      const count = lines.reduce((sum, line) => sum + line.qty, 0);
      const value = lines.reduce((sum, line) => sum + line.qty * Number(line.unitCost || 0), 0);
      const noCost = lines.filter((line) => !Number(line.unitCost || 0));
      const ok = await showConfirm(
        `${plural(count, "item")}, ${naira(value)} at cost, to ${name}. The bread leaves stock now.${
          noCost.length ? ` No cost price, so counted as ₦0: ${[...new Set(noCost.map((line) => line.name))].join(", ")}.` : ""
        }`,
        { title: `Send out to ${name}?`, confirmLabel: "Send out" }
      );
      if (!ok) return;

      if (!requestIdRef.current) requestIdRef.current = newRequestId();
      const result = await api("/api/bakery/batches", {
        method: "POST",
        body: JSON.stringify({
          locationId,
          tillId: till?._id || null,
          recipientType: recipient.type,
          staffId: recipient.type === "staff" ? recipient.staffId : undefined,
          customerId: recipient.type === "wholesale" ? recipient.customerId : undefined,
          items: lines.map((line) => ({ productionId: line.productionId, productId: line.productId, qty: line.qty })),
          notes,
          clientRequestId: requestIdRef.current,
        }),
      });
      requestIdRef.current = null;
      setPicks({});
      setNotes("");
      setRecipient((current) => ({ ...current, staffId: "", customerId: "" }));
      showToast(`${result.batch?.batchNumber || "Batch"} sent out to ${name}.`, "success", 4000);
      setView("out");
      await load();
    });

  const closeBatch = (batch, rows, valueBack, valueSold) =>
    run(async () => {
      const ok = await showConfirm(
        `Came back: ${naira(valueBack)} goes back into stock. Sold: ${naira(valueSold)} is recorded for ${batch.customerName} at cost. No money is taken at the till for it.`,
        { title: `Close ${batch.batchNumber}?`, confirmLabel: "Close batch" }
      );
      if (!ok) return;
      await api("/api/bakery/batches", {
        method: "PUT",
        body: JSON.stringify({
          id: batch._id,
          action: "close",
          locationId,
          returns: rows.map((row) => ({ productionId: row.item.productionId || "", productId: String(row.item.productId), qtyReturned: row.back })),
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

  const panel =
    view === "send" ? (
      <SendPanel
        data={data}
        customers={customers}
        setCustomers={setCustomers}
        recipient={recipient}
        setRecipient={setRecipient}
        lines={lines}
        removeLine={removeLine}
        notes={notes}
        setNotes={setNotes}
        busy={busy}
        online={online}
        onSend={sendOut}
      />
    ) : (
      <TodayPanel data={data} />
    );

  return (
    <div className="flex h-full min-h-0 flex-col bg-gray-50">
      <div className="shrink-0 border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FontAwesomeIcon icon={faBreadSlice} className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold text-gray-900">Bakery batch out</h2>
              <p className="truncate text-xs text-gray-500">
                {data?.location?.name || location?.name || "Warehouse"} · from the baker&apos;s batches · at cost price
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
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
              className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-2 text-xs font-semibold transition sm:text-sm ${
                view === entry.key ? "bg-white text-gray-900 shadow" : "text-gray-600 hover:text-gray-900"
              }`}
            >
              {entry.label}
              {entry.count > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-xs leading-none ${entry.key === "out" ? "bg-amber-500 text-white" : "bg-gray-200 text-gray-700"}`}>
                  {entry.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {!online && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <FontAwesomeIcon icon={faTriangleExclamation} className="h-4 w-4 shrink-0" />
          You&apos;re offline. Batch out needs internet: stock and batch numbers are kept on the server.
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {loading && !data ? (
          <div className="flex h-40 items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          </div>
        ) : loadError && !data ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{loadError}</div>
        ) : view === "send" ? (
          <div className="space-y-3">
            {openProductions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center">
                <FontAwesomeIcon icon={faBreadSlice} className="mb-2 h-6 w-6 text-gray-300" />
                <p className="font-semibold text-gray-800">Nothing baked to send out</p>
                <p className="mt-1 text-sm text-gray-500">
                  Bread goes out from the baker&apos;s batches. The baker records each baking batch in the inventory app (Bakery →
                  Baking batch), then it shows here.
                </p>
              </div>
            ) : (
              <>
                <p className="text-sm text-gray-600">
                  {plural(openProductions.length, "baking batch", "baking batches")} with bread to send · oldest first
                </p>
                {openProductions.map((production) => (
                  <ProductionCard key={production._id} production={production} today={today} picks={picks} setPick={setPick} />
                ))}
              </>
            )}
            {!sidePanel && <div className="overflow-hidden rounded-xl border border-amber-200 shadow-sm">{panel}</div>}
          </div>
        ) : view === "out" ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              {totals.outCount ? (
                <>
                  <strong>{plural(totals.outCount, "batch", "batches")}</strong> out · {naira(totals.outValue)} at cost. Record the
                  return when they come back.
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
            {!sidePanel && <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">{panel}</div>}
          </div>
        ) : (
          <div className="space-y-3">
            {doneToday.length === 0 ? (
              <p className="text-sm text-gray-500">No batches closed today yet.</p>
            ) : (
              <ul className="space-y-3">
                {doneToday.map((batch) => (
                  <DoneBatchCard key={batch._id} batch={batch} today={today} />
                ))}
              </ul>
            )}
            {!sidePanel && <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">{panel}</div>}
          </div>
        )}
      </div>

      {sidePanel && data && createPortal(panel, sidePanel)}
    </div>
  );
}
