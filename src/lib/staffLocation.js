/**
 * Where staff work. The inventory app's Staff page chooses it and saves the location's name
 * (`location`); older records have a locationName or locationId instead. Staff with none, or with one
 * that no longer exists, work at every location, and so do admins.
 */
import { normalizeStaffRole } from "./posPermissions";

const token = (value) => String(value || "").trim().toLowerCase();

/** The location a staff member is assigned to, or null for every location. */
export function assignedLocation(member, locations = []) {
  if (!member || normalizeStaffRole(member.role) === "admin") return null;
  const assigned = token(member.location ?? member.locationName ?? member.locationId);
  return (assigned && locations.find((location) => [location._id, location.id, location.name].some((value) => token(value) === assigned))) || null;
}

/** Whether a staff member shows at a location, and can sign in there. */
export function worksAt(member, locationId, locations) {
  const assigned = assignedLocation(member, locations);
  return !assigned || !locationId || token(assigned._id || assigned.id) === token(locationId);
}
