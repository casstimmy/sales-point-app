/**
 * TabNavigation Component
 * 
 * Screen switching tabs displayed in gray container
 * - MENU: Product selection and ordering
 * - CUSTOMERS: Customer management
 * - ORDERS: Order history and management
 * - BAKERY: Bakery batch out to drivers and wholesale customers (Warehouse till only)
 * - RESERVATIONS: Room reservations (Hotel till only), with how many are waiting: website requests to
 *   answer and guests due today. The rooms themselves are on MENU.
 */

import React from 'react';
import { useStaff } from '../../context/StaffContext';
import { isBakeryLocation } from '../../lib/bakeryLocation';
import { useHotelDesk } from './HotelDesk';

export default function TabNavigation({ activeTab, onTabChange }) {
  const { location } = useStaff();
  const { atHotel, board } = useHotelDesk();
  const waiting = board ? board.requests.length + board.arrivals.length : 0;
  const tabs = ['MENU', 'CUSTOMERS', 'ORDERS', ...(isBakeryLocation(location) ? ['BAKERY'] : []), ...(atHotel ? ['RESERVATIONS'] : [])];

  // The names on one line whatever the text size: as big as the bar has room for. A letter is about
  // two thirds of the text size wide; between the names are the gaps and the buttons' own padding.
  const fontSize = `min(14px * var(--text-scale, 1), (100cqw - ${(tabs.length * 3 - 1) * 0.25}rem) / ${(tabs.join("").length * 0.66).toFixed(1)})`;

  return (
    <div className="bg-neutral-300 rounded-lg flex gap-1 px-1.5 py-1.5 items-center w-full" style={{ containerType: "inline-size" }}>
      {tabs.map(tab => (
        <button
          key={tab}
          onClick={() => onTabChange(tab)}
          style={{ fontSize }}
          className={`relative px-1 py-1.5 sm:py-2 font-semibold transition-colors duration-base rounded-lg touch-manipulation flex-1 min-h-8 sm:min-h-9 ${
            activeTab === tab
              ? 'bg-white text-neutral-700 shadow-md'
              : 'bg-transparent text-neutral-600 hover:text-neutral-800'
          }`}
        >
          {tab}
          {tab === 'RESERVATIONS' && waiting > 0 && (
            <span aria-label={`${waiting} waiting`} className="absolute -right-1 -top-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[11px] font-bold leading-none text-amber-950">
              {waiting}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
