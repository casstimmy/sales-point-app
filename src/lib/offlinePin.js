/**
 * Offline sign-in for the till.
 *
 * Whenever the till is online it downloads the hashed passcodes of every active
 * staff member (GET /api/staff/offline-credentials). With no internet, a passcode
 * is checked against that saved list, so every staff member can sign in and
 * sell, not only people who signed in online on this till before.
 *
 * - Only bcrypt hashes are kept on the till, never the passcodes.
 * - Each download replaces the whole list, so a changed passcode or a switched-off
 *   account takes effect on every till the next time it is online.
 * - Five wrong offline passcodes lock offline sign-in on this till for 5 minutes.
 */

import bcrypt from "bcryptjs";

const CREDENTIALS_KEY = "pos_offline_staff_credentials";
const LOCKOUT_KEY = "pos_offline_pin_lockout";
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 10000;

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") || {};
  } catch {
    return {};
  }
};
const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the previous list stays in use.
  }
};

let refreshInFlight = null;

/**
 * Downloads the staff passcode list. Safe to call often: one request at a time,
 * and a failed download keeps the list already saved. Resolves to true on success.
 */
export function refreshOfflineCredentials() {
  if (typeof window === "undefined" || navigator.onLine === false) return Promise.resolve(false);
  if (refreshInFlight) return refreshInFlight;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS) : null;

  refreshInFlight = fetch("/api/staff/offline-credentials", {
    cache: "no-store",
    credentials: "same-origin",
    signal: controller?.signal,
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      if (!data?.success || !Array.isArray(data.credentials)) return false;
      const staff = {};
      data.credentials.forEach((entry) => {
        const hashes = Array.isArray(entry?.hashes) ? entry.hashes.filter(Boolean) : [];
        if (entry?.staffId && hashes.length) staff[String(entry.staffId)] = hashes;
      });
      writeJson(CREDENTIALS_KEY, { savedAt: data.issuedAt || new Date().toISOString(), staff });
      return true;
    })
    .catch(() => false)
    .finally(() => {
      if (timer) clearTimeout(timer);
      refreshInFlight = null;
    });

  return refreshInFlight;
}

/** When the staff passcode list was last downloaded (ISO string), or null. */
export function getOfflineCredentialsSavedAt() {
  return readJson(CREDENTIALS_KEY).savedAt || null;
}

/**
 * Checks a passcode with no internet.
 * Returns { ok: true } or
 * { ok: false, reason: "not-downloaded" | "not-on-list" | "mismatch" | "locked", retryInSeconds? }.
 */
export async function verifyOfflinePin(staffId, pin) {
  const lockout = readJson(LOCKOUT_KEY);
  if (lockout.until && Date.now() < lockout.until) {
    return { ok: false, reason: "locked", retryInSeconds: Math.ceil((lockout.until - Date.now()) / 1000) };
  }

  const saved = readJson(CREDENTIALS_KEY);
  if (!saved.savedAt || !saved.staff) {
    return { ok: false, reason: "not-downloaded" };
  }

  const hashes = saved.staff[String(staffId || "")];
  if (!Array.isArray(hashes) || hashes.length === 0) {
    return { ok: false, reason: "not-on-list" };
  }

  let matched = false;
  for (const hash of hashes) {
    try {
      if (await bcrypt.compare(String(pin || ""), hash)) {
        matched = true;
        break;
      }
    } catch {
      // A damaged hash just doesn't match.
    }
  }

  if (matched) {
    writeJson(LOCKOUT_KEY, {});
    return { ok: true };
  }

  const failures = Number(lockout.failures || 0) + 1;
  writeJson(
    LOCKOUT_KEY,
    failures >= MAX_FAILED_ATTEMPTS ? { failures: 0, until: Date.now() + LOCKOUT_MS } : { failures }
  );
  return { ok: false, reason: "mismatch" };
}

export function getOfflinePinErrorMessage(result) {
  if (result?.reason === "locked") {
    return `Too many wrong passcodes. Offline sign-in is locked for ${Math.ceil((result.retryInSeconds || 300) / 60)} minute(s).`;
  }
  if (result?.reason === "not-downloaded") {
    return "This till hasn't saved the staff passcodes yet. Connect to the internet once and any staff member can then sign in offline.";
  }
  if (result?.reason === "not-on-list") {
    return "This staff member isn't on this till's saved list yet (new or recently switched on). Connect to the internet to sign in.";
  }
  return "Incorrect passcode. Please try again.";
}
