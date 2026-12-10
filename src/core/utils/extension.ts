export function isExtensionContext(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime !== 'undefined' &&
    typeof chrome.runtime.id === 'string' &&
    chrome.runtime.id.length > 0
  );
}

export async function openDashboardRoute(route = '/'): Promise<void> {
  const normalized = route.startsWith('/') ? route : `/${route}`;
  if (isExtensionContext() && chrome.runtime.sendMessage) {
    try {
      await chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', route: normalized });
      return;
    } catch {
      const fallbackUrl = chrome.runtime.getURL(`dashboard.html#${normalized}`);
      window.open(fallbackUrl, '_blank', 'noopener');
      return;
    }
  }
  window.open(`dashboard.html#${normalized}`, '_blank', 'noopener');
}
