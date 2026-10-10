// D40: open the chat as soon as the widget is ready (this page exists only to show it). No data is passed to it.
(() => {
  const status = document.getElementById("help-status");
  let tries = 0;
  const timer = setInterval(() => {
    const tb = window.Thunderbolt;
    if (tb && typeof tb.open === "function") {
      clearInterval(timer);
      tb.open();
      status.textContent = "";
    } else if (++tries > 100) {   // ~10 s
      clearInterval(timer);
      status.textContent = "The help chat is not available right now.";
    }
  }, 100);
})();
