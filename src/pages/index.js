/**
 * Main POS System Page
 * 
 * Screen content only.
 * Layout, CartPanel, Sidebar, TopBar all provided by EpoNowLayout wrapper.
 */

import React, { useState } from 'react';
import MenuScreen from '../components/pos/MenuScreen';
import CustomersScreen from '../components/pos/CustomersScreen';
import OrdersScreen from '../components/pos/OrdersScreen';
import BakeryBatchScreen from '../components/pos/BakeryBatchScreen';
import ReservationsScreen from '../components/pos/ReservationsScreen';
import { useStaff } from '../context/StaffContext';
import { isBakeryLocation } from '../lib/bakeryLocation';
import { isHotelLocation } from '../lib/hotelLocation';

export default function POSPage({ activeTab, onTabChange, ordersView }) {
  // Use prop if provided by layout, otherwise use local state
  const [localActiveTab, setLocalActiveTab] = useState('MENU');
  const { location } = useStaff();
  const currentTab = activeTab !== undefined ? activeTab : localActiveTab;
  const setCurrentTab = onTabChange || setLocalActiveTab;

  const renderScreen = () => {
    switch (currentTab) {
      case 'MENU':
        return <MenuScreen />;
      case 'CUSTOMERS':
        return <CustomersScreen onNavigateToMenu={() => setCurrentTab('MENU')} />;
      case 'ORDERS':
        return <OrdersScreen onNavigateToMenu={() => setCurrentTab('MENU')} view={ordersView} />;
      case 'BAKERY':
        // Batch out is done at the bakery (Warehouse) till only.
        return isBakeryLocation(location) ? <BakeryBatchScreen /> : <MenuScreen />;
      case 'RESERVATIONS':
        // Rooms are reserved at the Hotel till only. The rooms themselves are on MENU.
        return isHotelLocation(location) ? <ReservationsScreen /> : <MenuScreen />;
      default:
        return <MenuScreen />;
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-gray-50">
      {renderScreen()}
    </div>
  );
}
