'use strict';

/**
 * Installable app plumbing.
 *
 * Registers the service worker, and offers an "Install app" button when the
 * browser says the site is installable. Android (Chrome) fires
 * beforeinstallprompt, which lets the button open the real system prompt —
 * no store, no APK.
 *
 * iOS never fires that event, so it gets a short hint instead.
 */
(function () {
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline support is a bonus, never a requirement */
    });
  });

  var deferredPrompt = null;
  var button = null;

  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function makeButton() {
    if (button) return button;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'pwa-install';
    button.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      '<path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"/></svg>' +
      '<span>Install app</span>';
    button.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      button.remove();
      button = null;
      if (choice.outcome === 'dismissed') {
        // Nothing to do — they can install later from the browser menu.
      }
    });
    document.body.appendChild(button);
    return button;
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    // Chrome's own mini-infobar is noisy; use our button instead.
    event.preventDefault();
    deferredPrompt = event;
    if (!isStandalone()) makeButton();
  });

  window.addEventListener('appinstalled', () => {
    if (button) button.remove();
    button = null;
    deferredPrompt = null;
  });

  // iOS Safari: no prompt event exists, so mention it once.
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS && !isStandalone() && !localStorage.getItem('gr_ios_hint')) {
    window.addEventListener('load', () => {
      setTimeout(() => {
        var tip = document.createElement('div');
        tip.className = 'pwa-ios-hint';
        tip.innerHTML =
          'Add GroomRoom to your home screen: tap <b>Share</b> then <b>Add to Home Screen</b>.' +
          '<button type="button" aria-label="Dismiss">×</button>';
        tip.querySelector('button').addEventListener('click', () => {
          localStorage.setItem('gr_ios_hint', '1');
          tip.remove();
        });
        document.body.appendChild(tip);
      }, 2500);
    });
  }
})();
