/* Light / dark before the first paint: the choice saved by the switch in the header, otherwise the
   system setting (or the theme the Claude app sets on the page). */
(function () {
  try {
    var t = localStorage.getItem("theme");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  } catch (e) { /* storage blocked: follow the system */ }
})();
