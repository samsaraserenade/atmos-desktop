// Loaded by index.html before the first paint (a file: the page's CSP allows
// no inline scripts). html[data-desktop]: the desktop's page, not a panel's
// window or the hidden one extensions run in. html[data-shell]: the taskbar and the rest of the shell
// are windows of their own (shell-host.cjs), not this page's.
(function () {
  document.documentElement.dataset.desktop = '';
  try {
    if (new URLSearchParams(location.search).get('shell') === '1') document.documentElement.dataset.shell = '';
  } catch (error) { /* the page draws its own taskbar */ }
})();
