const LABELS = { preparing: "En préparation", shipped: "Expédiée", delivered: "Livrée", cancelled: "Annulée" };
const STEPS = ["preparing", "shipped", "delivered"];
const $ = (id) => document.getElementById(id);

const orderId = Number(new URLSearchParams(location.search).get("id"));

/** Heure réelle (côté serveur) d'un statut, au format hh:mm:ss. */
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR") : "");

function render(order) {
  $("title").textContent = `Suivi de la commande n°${order.id}`;
  const badge = $("status");
  badge.className = `badge ${order.status}`;
  badge.textContent = LABELS[order.status];
  const index = STEPS.indexOf(order.status);
  for (const step of document.querySelectorAll(".step")) {
    const status = step.dataset.step;
    const i = STEPS.indexOf(status);
    step.className = "step" + (i < index ? " done" : i === index ? " current" : "");
    const time = order.history[status];
    step.replaceChildren(LABELS[status]);
    if (time) {
      const small = document.createElement("small");
      small.textContent = timeOf(time);
      step.append(document.createElement("br"), small);
    }
  }
  $("details").textContent =
    `Produit #${order.productId} × ${order.quantity} — passée le ${new Date(order.createdAt).toLocaleString("fr-FR")}`;
  $("ship").disabled = order.status !== "preparing";
  $("cancel").disabled = order.status !== "preparing";
}

// Compte à rebours jusqu'à la livraison automatique (F5), calculé à partir de la date
// de livraison prévue envoyée par le serveur : il est juste même si la page est ouverte en retard.
let timer = null;
function updateCountdown(order) {
  clearInterval(timer);
  timer = null;
  if (order.status === "delivered") {
    $("countdown").textContent = `Livrée à ${timeOf(order.history.delivered)}.`;
    return;
  }
  if (order.status !== "shipped" || !order.deliveryAt) {
    $("countdown").textContent = "";
    return;
  }
  const deliveryAt = Date.parse(order.deliveryAt);
  const tick = () => {
    const remaining = Math.ceil((deliveryAt - Date.now()) / 1000);
    $("countdown").textContent =
      remaining > 0
        ? `Expédiée à ${timeOf(order.history.shipped)} — livraison automatique dans ${remaining} s (à ${timeOf(order.deliveryAt)})`
        : "Livraison imminente…";
  };
  tick();
  timer = setInterval(tick, 250);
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

function log(text) {
  const li = document.createElement("li");
  li.textContent = text;
  $("log").prepend(li);
}

function onSnapshot(order) {
  // Historique déjà écoulé avant l'ouverture de la page, avec les vraies heures.
  const past = Object.entries(order.history).sort(([, a], [, b]) => Date.parse(a) - Date.parse(b));
  for (const [status, date] of past) log(`${timeOf(date)} — ${LABELS[status]} (avant l'ouverture de la page)`);
  log(`${timeOf(new Date().toISOString())} — page ouverte : ${LABELS[order.status]}`);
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
      updateCountdown(order);
      if (name === "order-snapshot") onSnapshot(order);
      else log(`${timeOf(order.history[order.status])} — ${name} : ${LABELS[order.status]}`);
    });
  }
  // B2 : le serveur annonce la fin du suivi (commande livrée ou annulée) → plus de reconnexion.
  let finished = false;
  source.addEventListener("end", () => {
    finished = true;
    source.close();
    $("conn").textContent = "■ suivi terminé";
  });
  source.onopen = () => { $("conn").textContent = "● connecté"; };
  source.onerror = () => {
    if (finished) return;
    if (source.readyState === EventSource.CLOSED && $("status").textContent !== "…") {
      // Le serveur a répondu 204 : commande terminée, le navigateur ne se reconnecte plus.
      $("conn").textContent = "■ suivi terminé";
    } else if (source.readyState === EventSource.CLOSED) {
      $("conn").textContent = "○ déconnecté";
      $("error").textContent = `Commande ${orderId} introuvable.`;
    } else {
      $("conn").textContent = "○ reconnexion…";
    }
  };
}
