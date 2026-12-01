import type { Request, Response } from "express";
import type { OrderEventData } from "./orders";
import type { Product } from "./types";

/** Noms des événements SSE : ceux des commandes sont distincts de ceux du stock. */
export type OrderEventName = "order-created" | "order-status" | "order-cancelled";
export type StockEventName = "stock-updated";

/** B3 : délai imposé aux navigateurs avant chaque tentative de reconnexion. */
const RETRY_MS = 5_000;
/** B4 : commentaire envoyé régulièrement pour qu'un proxy (coupure à 30 s) ne voie jamais le flux inactif. */
const HEARTBEAT_MS = 15_000;

type Subscriber = {
  res: Response;
  /** undefined : flux global (toutes les commandes + stock) ; sinon flux d'une seule commande. */
  orderId?: number;
  heartbeat: NodeJS.Timeout;
};

const subscribers = new Set<Subscriber>();

export function subscriberCount(): number {
  return subscribers.size;
}

/** Écrit un événement nommé au format SSE (une ligne data: par ligne de JSON). */
export function writeEvent(res: Response, event: string, data: unknown): void {
  const payload = JSON.stringify(data)
    .split("\n")
    .map((line) => `data: ${line}`)
    .join("\n");
  res.write(`event: ${event}\n${payload}\n\n`);
}

/** Ouvre un flux SSE et enregistre l'abonné ; il est retiré dès que la connexion se ferme (F8). */
export function openStream(req: Request, res: Response, orderId?: number): Subscriber {
  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write(`retry: ${RETRY_MS}\n\n`);

  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
  const subscriber: Subscriber = { res, orderId, heartbeat };
  subscribers.add(subscriber);
  console.log(`[SSE] abonné ajouté (${orderId ?? "global"}) — ${subscribers.size} abonné(s)`);

  req.on("close", () => {
    clearInterval(heartbeat);
    subscribers.delete(subscriber);
    console.log(`[SSE] abonné retiré (${orderId ?? "global"}) — ${subscribers.size} abonné(s)`);
  });
  return subscriber;
}

/** Diffuse un événement de commande : flux global + flux de cette commande uniquement (tri côté serveur, F10). */
export function broadcastOrder(event: OrderEventName, order: OrderEventData): void {
  for (const sub of subscribers) {
    if (sub.orderId === undefined || sub.orderId === order.id) {
      writeEvent(sub.res, event, order);
    }
  }
}

/** Diffuse une variation de stock aux abonnés du flux global. */
export function broadcastStock(product: Product): void {
  const event: StockEventName = "stock-updated";
  for (const sub of subscribers) {
    if (sub.orderId === undefined) writeEvent(sub.res, event, product);
  }
}
