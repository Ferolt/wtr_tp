import { getHistory, getOrders } from "./db";
import { changeStatus, DELIVERY_DELAY_MS, toEventData } from "./orders";
import { broadcastOrder } from "./sse";

const timers = new Map<number, NodeJS.Timeout>();

async function deliver(orderId: number): Promise<void> {
  timers.delete(orderId);
  try {
    const { order } = await changeStatus(orderId, "delivered");
    console.log(`[livraison] commande ${orderId} livrée automatiquement`);
    await broadcastOrder("order-status", await toEventData(order));
  } catch (err: unknown) {
    // La commande a pu être livrée manuellement entre-temps : rien à faire.
    console.warn(`[livraison] commande ${orderId} :`, err instanceof Error ? err.message : err);
  }
}

/** Programme la livraison 20 s après la date réelle d'expédition. */
function schedule(orderId: number, shippedAt: string | undefined): void {
  if (timers.has(orderId)) return;
  const elapsed = shippedAt ? Date.now() - Date.parse(shippedAt) : 0;
  const delayMs = Math.max(0, DELIVERY_DELAY_MS - elapsed);
  console.log(`[livraison] commande ${orderId} livrée dans ${Math.round(delayMs / 1000)} s`);
  timers.set(orderId, setTimeout(() => void deliver(orderId), delayMs));
}

/** Appelé à l'expédition (la date d'expédition est déjà enregistrée dans l'historique). */
export async function onShipped(orderId: number): Promise<void> {
  schedule(orderId, (await getHistory(orderId)).shipped);
}

/** Au démarrage, reprogramme les commandes expédiées mais pas encore livrées. */
export async function resumeDeliveries(): Promise<void> {
  for (const order of await getOrders()) {
    if (order.status === "shipped") await onShipped(order.id);
  }
}
