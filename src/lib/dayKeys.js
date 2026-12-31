/** Days as YYYY-MM-DD, in Lagos time, for the browser. */
const at = (key) => Date.parse(`${key}T12:00:00Z`);

export const todayKey = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
export const addDays = (key, days) => new Date(at(key) + days * 86400000).toISOString().slice(0, 10);
export const nightsFrom = (from, to) => Math.max(0, Math.round((at(to) - at(from)) / 86400000) || 0);
/** "Sat 27 Dec" */
export const shortDay = (key) => (key ? new Date(at(key)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "");
export const nightsText = (count) => `${count} ${count === 1 ? "night" : "nights"}`;
/** "14:30" as "2:30 pm", "12:00" as "12 noon" */
export const timeText = (time) => {
  const [hour, minute] = String(time || "").split(":").map(Number);
  if (hour === 12 && !minute) return "12 noon";
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
};
