// Configure your deployed Vercel origin here for native Android APK API calls.
// Web / PWA / local dev builds keep relative "/api/*" paths automatically.
const DEFAULT_NATIVE_API_BASE = "https://YOUR-VERCEL-APP.vercel.app";

export function isNativeAndroid() {
  try {
    return Boolean(
      typeof window !== "undefined" &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
    );
  } catch {
    return false;
  }
}

export function getApiBaseUrl() {
  if (!isNativeAndroid()) return "";
  try {
    const override = localStorage.getItem("amw-native-api-base");
    if (override && /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(override.trim())) {
      return override.trim().replace(/\/+$/, "");
    }
  } catch { /* ignore */ }
  return DEFAULT_NATIVE_API_BASE.replace(/\/+$/, "");
}

export function apiUrl(apiPath) {
  const path = String(apiPath || "");
  if (!path.startsWith("/")) return path;
  const base = getApiBaseUrl();
  return base ? `${base}${path}` : path;
}
