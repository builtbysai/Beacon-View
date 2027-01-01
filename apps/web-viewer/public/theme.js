/* global document, localStorage, window */
(() => {
  const root = document.documentElement;
  const key = 'beacon.theme';

  function refresh() {
    let preference;
    try {
      preference = localStorage.getItem(key);
    } catch {
      // Storage may be unavailable even when the browser supports it.
      return;
    }
    if (preference === 'light' || preference === 'dark') {
      root.dataset.theme = preference;
    } else {
      root.removeAttribute('data-theme');
    }
  }

  refresh();
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) refresh();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
})();
