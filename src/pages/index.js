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
import HotelScreen from '../components/pos/HotelScreen';
import { useStaff } from '../context/StaffContext';
import { isBakeryLocation } from '../lib/bakeryLocation';
import { isHotelLocation } from '../lib/hotelLocation';

export default function POSPage({ activeTab, onTabChange }) {
  // Use prop if provided by layout, otherwise use local state
  const [localActiveTab, setLocalActiveTab] = useState('MENU');
  const { location } = useStaff();
  const currentTab = activeTab !== undefined ? activeTab : localActiveTab;
  const setCurrentTab = onTabChange || setLocalActiveTab;
  const atHotel = isHotelLocation(location);
  // A room that is taken is looked after at the front desk
  const menu = <MenuScreen onOpenHotel={atHotel ? () => setCurrentTab('HOTEL') : undefined} />;

  const renderScreen = () => {
    switch (currentTab) {
      case 'MENU':
        return menu;
      case 'CUSTOMERS':
        return <CustomersScreen onNavigateToMenu={() => setCurrentTab('MENU')} />;
      case 'ORDERS':
        return <OrdersScreen onNavigateToMenu={() => setCurrentTab('MENU')} />;
      case 'BAKERY':
        // Batch out is done at the bakery (Warehouse) till only.
        return isBakeryLocation(location) ? <BakeryBatchScreen /> : menu;
      case 'HOTEL':
        // The front desk is at the Hotel till only.
        return atHotel ? <HotelScreen onNavigateToMenu={() => setCurrentTab('MENU')} /> : menu;
      default:
        return menu;
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-gray-50">
      {renderScreen()}
    </div>
  );
}
