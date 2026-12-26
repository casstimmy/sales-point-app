/** A made-up sale for Printer Settings: the sample on screen and the test receipt. Nothing is saved. */
export function buildTestReceipt(staff, location) {
  const items = [
    { name: 'Test item with a long product name to check wrapping', quantity: 2, price: 1500 },
    { name: 'Second item', quantity: 1, price: 12500 },
  ];
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return {
    _id: `TEST${Date.now().toString().slice(-8)}`,
    createdAt: new Date().toISOString(),
    staffName: staff?.name || 'Test',
    locationName: location?.name || '',
    locationAddress: location?.address || '',
    items,
    subtotal,
    total: subtotal,
    amountPaid: 20000,
    change: 20000 - subtotal,
    tenderPayments: [{ tenderName: 'CASH', amount: 20000 }],
    status: 'completed',
  };
}
