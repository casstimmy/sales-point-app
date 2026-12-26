/**
 * The side menu's Print buttons: the sale being rung up, and the last one completed on this till.
 */
import { toSaleItems } from './cartPricing';
import { getCompletedTransactions } from './offlineSync';

/** The open cart as an unpaid receipt, or null when it is empty. */
export function buildCartReceipt(cart, { totals, staff, location, till }) {
  if (!cart?.items?.length) return null;
  return {
    items: toSaleItems(cart, totals),
    total: totals.total,
    subtotal: totals.subtotal,
    tax: totals.tax,
    discount: totals.discountAmount || 0,
    discountName: totals.discountName || '',
    incrementAmount: totals.incrementAmount || 0,
    incrementName: totals.incrementName || '',
    promotionValueType: totals.promotionValueType || null,
    customerType: cart.customer?.type || null,
    staffId: staff?._id,
    staffName: staff?.name,
    locationId: location?._id,
    locationName: location?.name,
    locationAddress: location?.address || '',
    tillId: till?._id,
    tillNumber: till?.number,
    timestamp: new Date(),
    _id: Date.now().toString(),
    status: 'UNPAID',
  };
}

const saleTime = (sale) => new Date(sale?.createdAt || sale?.completedAt || 0).getTime() || 0;

/** The most recent sale made on this till, paid or on credit, or null. */
export async function getLastSale() {
  const sales = (await getCompletedTransactions({ withCredit: true })) || [];
  return sales.reduce((latest, sale) => (!latest || saleTime(sale) > saleTime(latest) ? sale : latest), null);
}
