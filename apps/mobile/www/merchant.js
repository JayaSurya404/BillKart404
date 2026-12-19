const statusLine = document.getElementById("status");
function update() {
  statusLine.textContent = navigator.onLine
    ? ""
    : "Offline. Check the connection before opening your shop.";
}
window.addEventListener("online", update);
window.addEventListener("offline", update);
update();
for (const button of document.querySelectorAll("button[data-route]")) {
  button.onclick = async () => {
    try {
      await window.Capacitor.Plugins.Merchant.launch({
        route: button.dataset.route,
      });
    } catch {
      statusLine.textContent =
        "Unable to open the merchant site. Check your browser and app configuration.";
    }
  };
}
