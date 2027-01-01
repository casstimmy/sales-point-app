/**
 * Numeric Keypad Component
 * 
 * Reusable numeric keypad for inputting amounts
 * Used in: OpenTillModal, CloseTillModal, tender input forms
 */

import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBackspace } from '@fortawesome/free-solid-svg-icons';
import { keyStyles, keypadDisplay } from './keypadStyles';

const KEY_NAMES = { CLEAR: 'Clear', BACKSPACE: 'Erase the last digit', '.': 'Point' };

export default function NumKeypad({ value, onChange, placeholder = "0.00", disabled = false, displayValue }) {
  const handleKeyPress = (key) => {
    if (disabled) return;

    let newValue = value.toString();

    if (key === 'CLEAR') {
      onChange('');
    } else if (key === 'BACKSPACE') {
      onChange(newValue.slice(0, -1));
    } else if (key === '.') {
      // Only allow one decimal point
      if (!newValue.includes('.')) {
        onChange(newValue + '.');
      }
    } else {
      // Add digit
      onChange(newValue + key);
    }
  };

  const key = (label, action, style, more = "") => (
    <button
      key={action}
      type="button"
      onClick={() => handleKeyPress(action)}
      disabled={disabled}
      aria-label={KEY_NAMES[action]}
      className={`${style} flex items-center justify-center px-2 py-3 text-xl ${more}`}
    >
      {label}
    </button>
  );
  const digit = (label, more) => key(label, label, keyStyles.digit, more);

  return (
    <div className="space-y-3">
      {/* Display */}
      <div className={`${keypadDisplay} p-3`}>
        <div className="mb-1 text-xs font-semibold text-neutral-700">{placeholder}</div>
        <div className="truncate text-3xl font-bold tabular-nums text-neutral-900">
          {displayValue || value || '0'}
        </div>
      </div>

      {/* Keypad Grid */}
      <div className="grid grid-cols-4 gap-2">
        {['7', '8', '9'].map((label) => digit(label))}
        {key('C', 'CLEAR', keyStyles.clear)}
        {['4', '5', '6'].map((label) => digit(label))}
        {key(<FontAwesomeIcon icon={faBackspace} className="h-6 w-6" />, 'BACKSPACE', keyStyles.erase)}
        {['1', '2', '3'].map((label) => digit(label))}
        {digit('.')}
        {digit('0', 'col-span-2')}
        {digit('00', 'col-span-2')}
      </div>
    </div>
  );
}
