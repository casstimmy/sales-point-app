/**
 * Settings changed but left without saving, to take a payment for example: they are there again when
 * the same person comes back to the page.
 */
import { useEffect, useRef } from "react";
import { showToast } from "../components/common/Toast";

const kept = new Map(); // page name → { staffId, settings }

export const keptChanges = (page, staffId) => {
  const changes = kept.get(page);
  return changes && changes.staffId === staffId ? changes.settings : null;
};

/** settings: what to keep, or null while there is nothing unsaved. Returns a ref to what would be kept. */
export function useKeptChanges(page, staffId, settings) {
  const latest = useRef(null);
  latest.current = settings ? { staffId, settings } : null;
  useEffect(
    () => () => {
      if (!latest.current) return void kept.delete(page);
      kept.set(page, latest.current);
      showToast(`Your changes are not saved yet. Open ${page} again to save them.`, "warning", 6000);
    },
    [page]
  );
  return latest;
}
