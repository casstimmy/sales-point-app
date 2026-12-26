/**
 * Printer Settings: how this till prints (see PrinterSettingsPanel). What is on the receipt comes
 * from the inventory app's Receipt Settings.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { useStaff } from '@/src/context/StaffContext';
import { hasPosPermission } from '@/src/lib/posPermissions';
import PrinterSettingsPanel from '@/src/components/printer/PrinterSettingsPanel';

export default function PrinterSettings() {
  const router = useRouter();
  const { staff, location } = useStaff();
  const refused = Boolean(staff) && !hasPosPermission(staff, 'printerSettingsAccess');

  useEffect(() => {
    if (refused) router.replace('/');
  }, [refused, router]);

  if (refused) return <div className="mx-auto max-w-3xl p-6 text-center text-gray-600">You do not have permission to open Printer Settings.</div>;
  return <PrinterSettingsPanel staff={staff} location={location} />;
}
