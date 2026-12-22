// When the page runs inside the GalWin desktop shell (pywebview), full screen is a state of the native window:
// the HTML Fullscreen API is unreliable in an embedded WebView2. In a browser, `pywebview` is absent and the
// slideshow keeps using the Fullscreen API.
interface HostApi {
  set_fullscreen?: (on: boolean) => Promise<boolean>;
}

function hostApi(): HostApi | null {
  return (window as unknown as { pywebview?: { api?: HostApi } }).pywebview?.api ?? null;
}

/** True when the native window handles full screen (the call is then already made). */
export function hostFullscreen(on: boolean): boolean {
  const api = hostApi();
  if (!api || typeof api.set_fullscreen !== "function") return false;
  void api.set_fullscreen(on).catch(() => {});
  return true;
}
