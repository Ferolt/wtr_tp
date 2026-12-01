const LABELS = { preparing: "En préparation", shipped: "Expédiée", delivered: "Livrée", cancelled: "Annulée" };
const STEPS = ["preparing", "shipped", "delivered"];
const $ = (id) => document.getElementById(id);

const orderId = Number(new URLSearchParams(location.search).get("id"));

function render(order) {
  $("title").textContent = `Suivi de la commande n°${order.id}`;
  const badge = $("status");
  badge.className = `badge ${order.status}`;
  badge.textContent = LABELS[order.status];
  const index = STEPS.indexOf(order.status);
  for (const step of document.querySelectorAll(".step")) {
    const i = STEPS.indexOf(step.dataset.step);
    step.className = "step" + (i < index ? " done" : i === index ? " current" : "");
  }
  $("details").textContent =
    `Produit #${order.productId} × ${order.quantity} — passée le ${new Date(order.createdAt).toLocaleString("fr-FR")}`;
}

function log(event, order) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString("fr-FR")} — ${event} : ${LABELS[order.status]}`;
  $("log").prepend(li);
}

if (!Number.isInteger(orderId) || orderId <= 0) {
  $("error").textContent = "Paramètre ?id=<numéro de commande> manquant ou invalide.";
} else {
  // Flux dédié à cette commande : le serveur ne lui envoie que ses propres événements (F10).
  const source = new EventSource(`/api/orders/${orderId}/events`);
  for (const name of ["order-snapshot", "order-status", "order-cancelled"]) {
    source.addEventListener(name, (e) => {
      const order = JSON.parse(e.data);
      render(order);
      log(name, order);
    });
  }
  source.onopen = () => { $("conn").textContent = "● connecté"; };
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) {
      $("conn").textContent = "○ déconnecté";
      $("error").textContent = `Commande ${orderId} introuvable.`;
    } else {
      $("conn").textContent = "○ reconnexion…";
    }
  };
}
