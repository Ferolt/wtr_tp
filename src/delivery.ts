import { getOrders, getShipments, setShipment } from "./db";
import { changeStatus } from "./orders";
import { broadcastOrder } from "./sse";

/** F5 : délai entre l'expédition et la livraison automatique. */
export const DELIVERY_DELAY_MS = 20_000;

const timers = new Map<number, NodeJS.Timeout>();

async function deliver(orderId: number): Promise<void> {
  timers.delete(orderId);
  try {
    const { order } = await changeStatus(orderId, "delivered");
    console.log(`[livraison] commande ${orderId} livrée automatiquement`);
    broadcastOrder("order-status", order);
  } catch (err: unknown) {
    // La commande a pu être livrée manuellement entre-temps : rien à faire.
    console.warn(`[livraison] commande ${orderId} :`, err instanceof Error ? err.message : err);
  }
}

function schedule(orderId: number, delayMs: number): void {
  if (timers.has(orderId)) return;
  console.log(`[livraison] commande ${orderId} livrée dans ${Math.round(Math.max(0, delayMs) / 1000)} s`);
  timers.set(orderId, setTimeout(() => void deliver(orderId), Math.max(0, delayMs)));
}

/** Appelé à l'expédition : mémorise la date d'expédition et programme la livraison. */
export async function onShipped(orderId: number): Promise<void> {
  await setShipment(orderId, new Date().toISOString());
  schedule(orderId, DELIVERY_DELAY_MS);
}

/** Au démarrage, reprogramme les commandes expédiées mais pas encore livrées. */
export async function resumeDeliveries(): Promise<void> {
  const shipments = await getShipments();
  for (const order of await getOrders()) {
    if (order.status !== "shipped") continue;
    const shippedAt = shipments[String(order.id)];
    const elapsed = shippedAt ? Date.now() - Date.parse(shippedAt) : 0;
    schedule(order.id, DELIVERY_DELAY_MS - elapsed);
  }
}
