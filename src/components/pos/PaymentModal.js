/**
 * PaymentModal Component
 * 
 * Modal for collecting payment details:
 * - Fetches tender types assigned to the location
 * - Amount paid for each tender
 * - Change calculation
 * - Numeric keypad for amounts
 * - Confirm/Cancel buttons
 * - Uses Nigerian Naira (₦) currency
 */

import React, { useState, useEffect } from 'react';
import Image from 'next/image';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark, faCheckCircle, faTimes, faBackspace } from '@fortawesome/free-solid-svg-icons';
import { useStaff } from '@/src/context/StaffContext';
import { useLocationTenders } from '@/src/hooks/useLocationTenders';
import { getUiSettings } from '@/src/lib/uiSettings';
import { getStoreLogo } from '@/src/lib/logoCache';
import { keyStyles, keypadDisplay, keypadTray } from '@/src/components/common/keypadStyles';

const TENDER_COLOR_MAP = {
  'Cash': 'bg-green-500',
  'Card': 'bg-primary-500',
  'Transfer': 'bg-purple-500',
  'Cheque': 'bg-neutral-500',
  'Other': 'bg-indigo-500',
};

export default function PaymentModal({ total, onConfirm, onCancel, inline = false }) {
  const { location } = useStaff();
  const { tenders: locationTenders, loading: tendersLoading, error: tendersError } = useLocationTenders();
  
  const [availableTenders, setAvailableTenders] = useState([]);
  const [tenders, setTenders] = useState({});
  const [selectedTender, setSelectedTender] = useState(null);
  const [displayAmount, setDisplayAmount] = useState('0');
  const [currentAmount, setCurrentAmount] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false); // Prevent double-click
  const [isMobile, setIsMobile] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState(''); // Duplicate tender warning
  const lastAddRef = React.useRef({ tenderId: null, amount: 0, time: 0 });

  // Use pre-fetched location tenders from hook
  useEffect(() => {
    console.log('💳 PaymentModal: Using location tenders from hook');
    console.log('📍 Location:', location?.name);
    console.log('🏪 Location tenders:', locationTenders);
    console.log('📋 Tenders loading:', tendersLoading, 'Error:', tendersError);

    if (tendersLoading) {
      setLoading(true);
      return;
    }

    if (tendersError && locationTenders.length === 0) {
      console.warn('⚠️ Error loading tenders:', tendersError);
      setError(tendersError);
      setLoading(false);
      return;
    }

    if (locationTenders.length === 0) {
      console.warn('⚠️ No tenders available for location');
      setError(null);
      setAvailableTenders([]);
      setLoading(false);
      return;
    }

    // Tenders are already normalized from the hook
    setAvailableTenders(locationTenders);

    // Initialize tenders object
    const tendersObj = {};
    locationTenders.forEach(tender => {
      tendersObj[tender.id] = 0;
    });
    setTenders(tendersObj);

    // Set first tender as selected
    if (locationTenders.length > 0) {
      setSelectedTender(locationTenders[0].id);
    }

    setLoading(false);
  }, [locationTenders, tendersLoading, tendersError, location]);

  console.log('💳 PaymentModal opened with total:', total);
  console.log('📍 Location:', location);
  console.log('📍 Location._id:', location?._id);
  console.log('🏪 Available tenders:', availableTenders);

  // Calculate total paid and change
  const totalPaid = Object.values(tenders).reduce((sum, val) => sum + val, 0);
  const change = Math.max(0, totalPaid - total);
  const isPaymentComplete = totalPaid >= total;
  const [uiSettings, setUiSettings] = useState(getUiSettings());

  useEffect(() => {
    const handleSettingsUpdate = (event) => {
      if (event?.detail) {
        setUiSettings(event.detail);
      } else {
        setUiSettings(getUiSettings());
      }
    };

    handleSettingsUpdate();
    window.addEventListener('uiSettings:updated', handleSettingsUpdate);
    return () => window.removeEventListener('uiSettings:updated', handleSettingsUpdate);
  }, []);

  useEffect(() => {
    const updateIsMobile = () => {
      if (typeof window === 'undefined') return;
      setIsMobile(window.matchMedia('(max-width: 640px)').matches);
    };
    updateIsMobile();
    window.addEventListener('resize', updateIsMobile);
    return () => window.removeEventListener('resize', updateIsMobile);
  }, []);

  const quickAmountSettings = uiSettings.payment?.quickAmounts || {};
  const paymentContentSize = uiSettings.payment?.contentSize || "standard";
  const keypadSize = uiSettings.payment?.keypadSize || "standard";
  const contentSizeClass = {
    compact: "text-[14px]",
    standard: "text-[16px]",
    large: "text-[18px]",
  }[paymentContentSize] || "text-[16px]";
  const keypadButtonClass = {
    compact: "text-lg py-2.5",
    standard: "text-2xl py-3.5",
    large: "text-3xl py-4.5",
  }[keypadSize] || "text-2xl py-3.5";

  // Format Nigerian Naira with comma separators
  const formatNaira = (amount) => {
    return `₦${Number(amount).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  // Handle numeric input
  const handleNumberClick = (num) => {
    const newAmount = currentAmount + num.toString();
    setCurrentAmount(newAmount);
    setDisplayAmount(newAmount || '0');
  };

  // Handle decimal point
  const handleDecimal = () => {
    if (!currentAmount.includes('.')) {
      const newAmount = currentAmount + '.';
      setCurrentAmount(newAmount);
      setDisplayAmount(newAmount);
    }
  };

  // Handle backspace
  const handleBackspace = () => {
    const newAmount = currentAmount.slice(0, -1);
    setCurrentAmount(newAmount);
    setDisplayAmount(newAmount || '0');
  };

  // Clear current amount
  const handleClear = () => {
    setCurrentAmount('');
    setDisplayAmount('0');
  };

  // Clear all tenders (Payment Breakdown)
  const handleClearAllTenders = () => {
    const clearedTenders = {};
    availableTenders.forEach(tender => {
      clearedTenders[tender.id] = 0;
    });
    setTenders(clearedTenders);
    handleClear();
  };

  // Add amount to selected tender
  const handleAdd = () => {
    const amount = parseFloat(currentAmount) || 0;
    if (amount > 0) {
      const now = Date.now();
      const last = lastAddRef.current;

      // Detect duplicate: same tender, same amount, within 10 seconds
      if (last.tenderId === selectedTender && last.amount === amount && (now - last.time) < 10000) {
        const tenderName = availableTenders.find(t => t.id === selectedTender)?.name || 'this tender';
        setDuplicateWarning(`${formatNaira(amount)} was already added to ${tenderName}. Added again.`);
        setTimeout(() => setDuplicateWarning(''), 4000);
      } else {
        setDuplicateWarning('');
      }

      lastAddRef.current = { tenderId: selectedTender, amount, time: now };

      setTenders(prev => ({
        ...prev,
        [selectedTender]: prev[selectedTender] + amount
      }));
      handleClear();
    }
  };

  // Remove last tender entry for selected type (simple undo)
  const handleRemoveLastTender = () => {
    setTenders(prev => ({
      ...prev,
      [selectedTender]: Math.max(0, prev[selectedTender] - (parseFloat(currentAmount) || 1))
    }));
  };

  // Handle confirm
  const handleConfirm = async () => {
    if (isPaymentComplete && !isProcessing) {
      setIsProcessing(true); // Prevent double-click
      try {
      // Find the selected tender object to get the name
      const selectedTenderObj = availableTenders.find(t => t.id === selectedTender || t._id === selectedTender);
      const tenderName = selectedTenderObj?.name || selectedTender;
      
      // Convert tenders object from ID keys to name keys
      const tendersWithNames = {};
      Object.entries(tenders).forEach(([tenderId, amount]) => {
        const tender = availableTenders.find(t => t.id === tenderId || t._id === tenderId);
        const name = tender?.name || tenderId;
        tendersWithNames[name] = amount;
      });
      
      console.log('💳 Payment confirmed with tenderType:', tenderName);
      console.log('💳 Tenders breakdown:', tendersWithNames);
      
      // NEW: Build split payment array for multiple tender support
      const tenderPayments = [];
      Object.entries(tenders).forEach(([tenderId, amount]) => {
        if (parseFloat(amount) > 0) {
          const tender = availableTenders.find(t => t.id === tenderId || t._id === tenderId);
          tenderPayments.push({
            tenderId: tender?.id || tenderId,
            tenderName: tender?.name || tenderId,
            amount: parseFloat(amount)
          });
        }
      });
      
      // If split payment is used, send tenderPayments; otherwise use legacy tenderType
      await Promise.resolve(onConfirm({
        tenderType: tenderName,           // Legacy: primary tender name
        tenderPayments: tenderPayments,    // New: array of split payments
        tenders: tendersWithNames,         // Breakdown by name
        totalPaid: totalPaid,
        change: change,
        amountPaid: totalPaid,
      }));
      } finally {
        setIsProcessing(false);
      }
    }
  };

  if (loading) {
    const loadingContent = (
      <div className="bg-gradient-to-br from-cyan-600 to-cyan-700 rounded-xl shadow-2xl p-8 text-center w-full max-w-md">
        {/* Logo */}
        <div className="w-20 h-20 bg-white rounded-full flex items-center justify-center mx-auto mb-5 shadow-lg overflow-hidden">
          <Image 
            src={getStoreLogo()} 
            alt="Store Logo" 
            width={72}
            height={72}
            className="object-contain"
            onError={(e) => {
              e.target.onerror = null;
              e.target.src = '/images/placeholder.jpg';
            }}
            unoptimized
          />
        </div>

        {/* Loading Text */}
        <p className="text-white font-bold text-lg mb-2">Loading Payment Methods</p>
        <p className="text-cyan-100 text-sm mb-6 font-medium">Fetching available tenders...</p>

        {/* Progress Bar */}
        <div className="mb-4">
          <div className="w-full h-2 bg-cyan-900 rounded-full overflow-hidden shadow-inner">
            <div 
              className="h-full bg-gradient-to-r from-cyan-300 to-green-300 rounded-full animate-pulse shadow-lg"
              style={{ width: '60%' }}
            />
          </div>
        </div>
      </div>
    );

    return inline ? loadingContent : (
      <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
        {loadingContent}
      </div>
    );
  }

  if (error || availableTenders.length === 0) {
    // NOTE: Do NOT auto-redirect - let user close modal and handle login through Layout
    // The Layout component will show StaffLogin when staff is null

    const errorContent = (
      <div className="bg-white rounded-lg shadow-2xl max-w-2xl w-full p-6">
          {error && <p className="text-red-600 font-semibold mb-4">Error: {error}</p>}
          {!error && availableTenders.length === 0 && !loading && (
            <>
              <div className="flex items-start gap-3 mb-4">
                <span className="text-3xl">⚠️</span>
                <div>
                  <p className="text-red-600 font-semibold text-lg">No Payment Methods Configured</p>
                  <p className="text-gray-600 text-sm mt-1">
                    Location: <span className="font-medium">{location?.name || 'Unknown'}</span>
                  </p>
                </div>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded p-4 mb-4">
                <p className="text-blue-900 text-sm font-semibold mb-3">📋 To Enable Payment Methods:</p>
                <ol className="text-blue-800 text-sm list-decimal list-inside space-y-2">
                  <li>Go to <span className="bg-blue-100 px-2 py-1 rounded">Settings → Location Tenders & Categories</span></li>
                  <li>Select <span className="font-medium">&quot;{location?.name}&quot;</span> from the location dropdown</li>
                  <li>Check the payment methods you want to enable (Cash, Card, Mobile Money, etc.)</li>
                  <li>Return to POS and try processing a transaction again</li>
                </ol>
              </div>
              <p className="text-gray-600 text-xs">
                💡 Contact your inventory manager if you need help assigning payment methods to this location.
              </p>
            </>
          )}
          <button
            onClick={onCancel}
            className="mt-6 w-full px-4 py-2 bg-gray-500 text-white rounded hover:bg-gray-600"
          >
            Close
          </button>
      </div>
    );

    return inline ? errorContent : (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
        {errorContent}
      </div>
    );
  }

  const paymentContent = (
    <div className={`${inline ? 'bg-white rounded-xl border border-neutral-200 shadow-lg w-full' : 'bg-white rounded-xl shadow-2xl max-w-4xl w-full h-[calc(100vh-1rem)]'} flex flex-col overflow-hidden relative z-50 ${contentSizeClass}`}>
        {/* Header */}
        <div className="bg-cyan-800 text-white px-3 py-2 sm:px-4 sm:py-3 flex justify-between items-center flex-shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-white">Complete Payment</h2>
            <p className="text-white text-[11px] sm:text-xs">Select payment method and enter amount</p>
          </div>
          {onCancel && (
            <button
              onClick={onCancel}
              aria-label="Close payment"
              className="hover:bg-white/20 p-1.5 rounded transition-all active:scale-95"
            >
              <FontAwesomeIcon icon={faXmark} className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Main Content */}
        <div className="flex-1 p-2 sm:p-3 grid grid-cols-3 gap-2 sm:gap-3 overflow-hidden">
          {/* Left Column: Amount Summary */}
          <div className="space-y-2">
            {/* Total Due Card */}
            <div className="bg-gray-100 border-2 border-gray-500 rounded-lg p-2 sm:p-3">
              <p className="text-xs text-gray-700 font-bold uppercase">Total Due</p>
              <p className="text-lg sm:text-xl font-black text-gray-900">
                {formatNaira(total)}
              </p>
            </div>

            {/* Amount Paid Card */}
            <div className={`rounded-lg p-2 sm:p-3 border-2 ${
              isPaymentComplete 
                ? 'bg-[#f0fdf4] border-[#15803d]' 
                : 'bg-[#fff7ed] border-[#c2410c]'
            }`}>
              <p className={`text-xs font-bold uppercase ${isPaymentComplete ? 'text-[#166534]' : 'text-[#9a3412]'}`}>
                Amount Paid
              </p>
              <p className={`text-lg sm:text-xl font-black ${isPaymentComplete ? 'text-[#166534]' : 'text-[#9a3412]'}`}>
                {formatNaira(totalPaid)}
              </p>
            </div>

            {/* Change Display */}
            {isPaymentComplete && (
              <div className="bg-cyan-50 border-2 border-cyan-800 rounded-lg p-2 sm:p-3">
                <p className="text-xs text-cyan-900 font-bold uppercase">Change Due</p>
                <p className="text-lg sm:text-xl font-black text-cyan-900">
                  {formatNaira(change)}
                </p>
              </div>
            )}

            {/* Remaining */}
            {!isPaymentComplete && totalPaid > 0 && (
              <div className="bg-[#fef2f2] border-2 border-[#b91c1c] rounded-lg p-2 sm:p-3">
                <p className="text-xs text-[#991b1b] font-bold uppercase">Still Needed</p>
                <p className="text-lg sm:text-xl font-black text-[#991b1b]">
                  {formatNaira(total - totalPaid)}
                </p>
              </div>
            )}

            {/* Tenders Summary */}
            <div className="bg-white border-2 border-gray-400 rounded-xl p-2 sm:p-3">
              <div className="flex justify-between items-center mb-2">
                <p className="text-xs font-bold text-gray-700 uppercase">Payment Breakdown</p>
                {Object.values(tenders).some(v => v > 0) && (
                  <button
                    onClick={handleClearAllTenders}
                    className="text-xs px-2.5 py-1.5 bg-[#b91c1c] hover:bg-[#991b1b] text-white font-bold rounded transition-all"
                  >
                    Clear All
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {availableTenders.map(tender => (
                  tenders[tender.id] > 0 && (
                    <div key={tender.id} className="flex justify-between items-center text-sm">
                      <span className="text-gray-900 font-medium">{tender.name}</span>
                      <span className="font-bold text-gray-900">
                        {formatNaira(tenders[tender.id])}
                      </span>
                    </div>
                  )
                ))}
                {Object.values(tenders).every(v => v === 0) && (
                  <p className="text-gray-600 text-xs text-center py-2">No payments added yet</p>
                )}
              </div>
            </div>
          </div>

          {/* Middle Column: Payment Methods & Input */}
          <div className="flex flex-col space-y-3">
            {/* Payment Methods */}
            <div>
              <p className="text-xs font-bold text-gray-700 uppercase mb-2">Payment Methods</p>
              <div className="grid grid-cols-2 gap-2">
                {availableTenders.map(tender => (
                  <button
                    key={tender.id}
                    onClick={() => {
                      setSelectedTender(tender.id);
                      handleClear();
                    }}
                    aria-pressed={selectedTender === tender.id}
                    className={`p-2 sm:p-3 rounded-xl font-semibold border-2 transition-all text-xs sm:text-sm active:scale-[0.98] ${
                      selectedTender === tender.id
                        ? 'bg-cyan-800 border-cyan-900 text-white shadow-lg ring-2 ring-cyan-400'
                        : 'bg-white text-gray-900 hover:bg-gray-100 border-gray-500'
                    }`}
                  >
                    <div className="font-bold">{tender.name}</div>
                    <div className={`text-xs mt-0.5 ${selectedTender === tender.id ? 'text-white' : 'text-gray-700'}`}>
                      {formatNaira(tenders[tender.id])}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Amount Input Display */}
            <div className={`${keypadDisplay} p-3 sm:p-4`}>
              <p className="text-gray-700 text-xs font-bold uppercase mb-1 text-left">
                Entering for: {availableTenders.find(t => t.id === selectedTender)?.name || 'Select Method'}
              </p>
              <p className="text-3xl sm:text-4xl font-black text-gray-900 font-mono">
                ₦{Number(displayAmount || 0).toLocaleString('en-NG')}
              </p>
            </div>

            {/* Duplicate Amount Warning */}
            {duplicateWarning && (
              <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 flex items-center gap-2 animate-pulse">
                <span className="text-amber-600 text-sm">⚠️</span>
                <p className="text-[#78350f] text-xs font-semibold flex-1">{duplicateWarning}</p>
                <button onClick={() => setDuplicateWarning('')} aria-label="Dismiss" className="text-[#78350f] text-xs font-bold">✕</button>
              </div>
            )}

            {/* Quick Amount Buttons */}
            <div className="grid grid-cols-4 gap-1.5">
              {[500, 1000, 2000, 5000, 10000, 20000, 50000]
                .filter(amount => quickAmountSettings[amount] !== false)
                .map(amount => (
                <button
                  key={amount}
                  onClick={() => {
                    setCurrentAmount(amount.toString());
                    setDisplayAmount(amount.toString());
                  }}
                  className={`${keyStyles.digit} py-1.5 sm:py-2 px-1 text-xs sm:text-sm`}
                >
                  ₦{amount >= 1000 ? `${amount / 1000}K` : amount}
                </button>
              ))}
              {quickAmountSettings.exact !== false && (
                <button
                  onClick={() => {
                    setCurrentAmount(total.toString());
                    setDisplayAmount(total.toString());
                  }}
                  className="py-1.5 sm:py-2 px-1 bg-cyan-800 hover:bg-cyan-900 border-2 border-cyan-900 rounded-lg text-xs sm:text-sm font-bold text-white transition-all active:scale-95"
                >
                  EXACT
                </button>
              )}
            </div>
          </div>

          {/* Right Column: Numeric Keypad (desktop) or native input (mobile) */}
          <div className="flex flex-col space-y-1.5">
            {isMobile ? (
              <>
                <p className="text-xs font-bold text-gray-700 uppercase text-center">Amount</p>
                <input
                  type="number"
                  inputMode="decimal"
                  value={currentAmount}
                  onChange={(e) => {
                    setCurrentAmount(e.target.value);
                    setDisplayAmount(e.target.value || '0');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleAdd();
                    }
                  }}
                  placeholder="Enter amount"
                  className="w-full px-3 py-2 rounded-lg border-2 border-gray-500 bg-white text-gray-900 placeholder:text-gray-600 focus:outline-none focus:border-cyan-800 focus:ring-2 focus:ring-cyan-300 text-sm font-semibold"
                />
                <div className="space-y-1.5">
                  <button
                    onClick={handleClear}
                    className={`w-full py-2 text-xs ${keyStyles.clear}`}
                  >
                    CLEAR
                  </button>
                  <button
                    onClick={handleAdd}
                    className={`w-full py-2.5 text-sm shadow-lg ${keyStyles.confirm}`}
                  >
                    + ADD AMOUNT
                  </button>
                </div>
              </>
            ) : (
              <div className={`flex flex-1 flex-col gap-2 ${keypadTray}`}>
                <p className="text-xs font-bold text-white uppercase text-center">Keypad</p>

                {/* Number Grid */}
                <div className="grid grid-cols-3 gap-1.5 flex-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                    <button
                      key={num}
                      onClick={() => handleNumberClick(num)}
                      className={`${keyStyles.digit} ${keypadButtonClass}`}
                    >
                      {num}
                    </button>
                  ))}

                  {/* Zero and Decimal */}
                  <button
                    onClick={() => handleNumberClick(0)}
                    className={`col-span-2 ${keyStyles.digit} ${keypadButtonClass}`}
                  >
                    0
                  </button>
                  <button
                    onClick={handleDecimal}
                    aria-label="Point"
                    className={`${keyStyles.digit} ${keypadButtonClass}`}
                  >
                    .
                  </button>
                </div>

                {/* Action Buttons */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={handleBackspace}
                    className={`py-2.5 text-xs sm:text-sm ${keyStyles.erase}`}
                  >
                    ← BACK
                  </button>
                  <button
                    onClick={handleClear}
                    className={`py-2.5 text-xs sm:text-sm ${keyStyles.clear}`}
                  >
                    CLEAR
                  </button>
                  <button
                    onClick={handleAdd}
                    className={`col-span-2 py-2.5 sm:py-3 text-sm sm:text-base shadow-lg ${keyStyles.confirm}`}
                  >
                    + ADD AMOUNT
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer - Action Buttons */}
        <div className="px-3 py-2 bg-gray-100 border-t border-gray-300 grid grid-cols-2 gap-3 flex-shrink-0">
          <button
            onClick={onCancel}
            className="flex items-center justify-center gap-2 py-3 bg-white hover:bg-gray-100 border-2 border-gray-500 rounded-lg transition-all active:scale-[0.98]"
          >
            <div className="w-10 h-10 bg-gray-700 rounded-full flex items-center justify-center">
              <FontAwesomeIcon icon={faTimes} className="w-5 h-5 text-white" />
            </div>
            <span className="text-gray-900 font-bold text-base">Cancel</span>
          </button>
          <button
            onClick={handleConfirm}
            disabled={!isPaymentComplete || isProcessing}
            className={`flex items-center justify-center gap-2 py-3 rounded-lg border-2 transition-all ${
              isPaymentComplete && !isProcessing
                ? 'bg-[#15803d] hover:bg-[#166534] border-[#166534] active:scale-[0.98]'
                : 'bg-gray-200 cursor-not-allowed border-dashed border-gray-400'
            }`}
          >
            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
              isPaymentComplete && !isProcessing ? 'bg-white' : 'bg-gray-500'
            }`}>
              <FontAwesomeIcon icon={faCheckCircle} className={`w-5 h-5 ${isPaymentComplete && !isProcessing ? 'text-[#15803d]' : 'text-white'}`} />
            </div>
            <span className={`font-bold text-base ${isPaymentComplete && !isProcessing ? 'text-white' : 'text-gray-700'}`}>
              {isProcessing ? 'Processing...' : 'Confirm'}
            </span>
          </button>
        </div>
    </div>
  );

  return inline ? paymentContent : (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-2">
      {paymentContent}
    </div>
  );
}
