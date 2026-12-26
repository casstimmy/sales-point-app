/** The store's screen settings, kept up to date when they are changed in System Settings. */
import { useEffect, useState } from "react";
import { getUiSettings } from "../lib/uiSettings";

export function useUiSettings() {
  const [settings, setSettings] = useState(getUiSettings);
  useEffect(() => {
    const update = (event) => setSettings(event?.detail || getUiSettings());
    window.addEventListener("uiSettings:updated", update);
    return () => window.removeEventListener("uiSettings:updated", update);
  }, []);
  return settings;
}
