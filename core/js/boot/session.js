// Loaded by index.html before the first paint (a file: the page's CSP allows
// no inline scripts). In the Atmos session on Linux (main.js adds
// session=1 to the page's address) the page is the desktop: html[data-session]
// takes the window header away before it's drawn (no title bar, no drag
// area; app.js removes the element) and puts Atmos's taskbar in.
(function () {
  try {
    var query = new URLSearchParams(location.search);
    if (query.get('session') === '1') document.documentElement.dataset.session = '';
    // The shell's windows (the taskbar…) are windows of their own: not this page's (shell-host.cjs).
    if (query.get('shell') === '1') document.documentElement.dataset.shell = '';
  } catch (error) { /* an app window, as on Windows */ }
})();
