// D40: open the chat as soon as the widget is ready (this page exists only to show it). No data is passed to it.
// The widget's own launcher is off (data-host-launcher), so if the visitor closes the chat with its × this page offers
// a first-party "Start chat" button to reopen it.
(() => {
  const status = document.getElementById("help-status");
  const again = document.getElementById("help-reopen");
  let tries = 0;
  const timer = setInterval(() => {
    const tb = window.Thunderbolt;
    if (tb && typeof tb.open === "function") {
      clearInterval(timer);
      if (typeof tb.on === "function") {
        tb.on("close", () => { again.hidden = false; again.focus(); });
        tb.on("open", () => { again.hidden = true; });
      }
      again.addEventListener("click", () => tb.open());
      tb.open();
      status.textContent = "";
    } else if (++tries > 100) {   // ~10 s
      clearInterval(timer);
      status.textContent = "The help chat is not available right now.";
    }
  }, 100);
})();
