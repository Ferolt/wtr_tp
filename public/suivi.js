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

// Compte à rebours indicatif jusqu'à la livraison automatique (F5) ; c'est le serveur qui livre.
let timer = null;
function updateCountdown(event, order) {
  if (order.status !== "shipped") {
    clearInterval(timer);
    timer = null;
    $("countdown").textContent = order.status === "delivered" ? "Livrée automatiquement par le serveur." : "";
    return;
  }
  if (timer) return;
  if (event !== "order-status") {
    // Page ouverte alors que la commande était déjà expédiée : heure d'expédition inconnue.
    $("countdown").textContent = "Livraison automatique en cours (20 s après l'expédition)…";
    return;
  }
  let remaining = 20;
  const tick = () => {
    $("countdown").textContent = `Livraison automatique dans ${remaining} s…`;
    remaining = Math.max(0, remaining - 1);
  };
  tick();
  timer = setInterval(tick, 1000);
}

async function changeStatus(status) {
  $("error").textContent = "";
  const res = await fetch(`/api/orders/${orderId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) $("error").textContent = `${res.status} — ${(await res.json()).error}`;
  // Pas de mise à jour ici : l'affichage suit uniquement les événements SSE.
}

$("ship").onclick = () => changeStatus("shipped");
$("cancel").onclick = () => changeStatus("cancelled");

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
      updateCountdown(name, order);
      $("ship").disabled = order.status !== "preparing";
      $("cancel").disabled = order.status !== "preparing";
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
