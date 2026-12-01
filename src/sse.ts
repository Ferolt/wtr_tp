import type { Request, Response } from "express";
import { appendEvent, getEvents } from "./db";
import type { OrderEventData } from "./orders";
import type { Product, Status } from "./types";

/** Noms des événements SSE : ceux des commandes sont distincts de ceux du stock. */
export type OrderEventName = "order-created" | "order-status" | "order-cancelled";
export type StockEventName = "stock-updated";

/** B1 : événement de commande numéroté et conservé, pour rejouer ceux qu'une page a manqués. */
export type StoredEvent = {
  id: number;
  orderId: number;
  event: OrderEventName;
  data: OrderEventData;
};

/** B3 : délai imposé aux navigateurs avant chaque tentative de reconnexion. */
const RETRY_MS = 5_000;
/** B4 : commentaire envoyé régulièrement pour qu'un proxy (coupure à 30 s) ne voie jamais le flux inactif. */
const HEARTBEAT_MS = 15_000;

export type Subscriber = {
  res: Response;
  /** undefined : flux global (toutes les commandes + stock) ; sinon flux d'une seule commande. */
  orderId?: number;
  heartbeat: NodeJS.Timeout;
};

const subscribers = new Set<Subscriber>();

/** Journal des événements de commande, gardé en mémoire et persisté dans JsonDB. */
let eventLog: StoredEvent[] = [];

export async function initEventLog(): Promise<void> {
  // Copie : JsonDB renvoie son tableau interne, qu'appendEvent() complète déjà.
  eventLog = [...(await getEvents())];
}

/** Écrit un événement nommé au format SSE (une ligne data: par ligne de JSON), avec un id optionnel. */
export function writeEvent(res: Response, event: string, data: unknown, id?: number): void {
  const payload = JSON.stringify(data)
    .split("\n")
    .map((line) => `data: ${line}`)
    .join("\n");
  res.write(`${id === undefined ? "" : `id: ${id}\n`}event: ${event}\n${payload}\n\n`);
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

/** B2 : une commande livrée ou annulée n'évoluera plus, son flux de suivi peut se terminer. */
export function isFinal(status: Status): boolean {
  return status === "delivered" || status === "cancelled";
}

/**
 * B2 : termine le flux d'une commande. L'événement "end" demande à la page de fermer son
 * EventSource (sinon le navigateur se reconnecterait après la fermeture de la connexion).
 */
export function endStream(sub: Subscriber): void {
  writeEvent(sub.res, "end", { reason: "commande terminée" });
  clearInterval(sub.heartbeat);
  subscribers.delete(sub);
  sub.res.end();
}

/** B1 : événements d'une commande postérieurs au dernier id reçu par le navigateur. */
export function eventsSince(orderId: number, lastId: number): StoredEvent[] {
  return eventLog.filter((e) => e.orderId === orderId && e.id > lastId);
}

/** Dernier événement connu d'une commande (son état le plus récent et son id). */
export function lastEventOf(orderId: number): StoredEvent | undefined {
  for (let i = eventLog.length - 1; i >= 0; i--) {
    if (eventLog[i].orderId === orderId) return eventLog[i];
  }
  return undefined;
}

/**
 * Diffuse un événement de commande : flux global + flux de cette commande uniquement (tri côté serveur, F10).
 * Sur le flux d'une commande, l'événement porte un id (B1).
 */
export async function broadcastOrder(event: OrderEventName, order: OrderEventData): Promise<void> {
  const stored: StoredEvent = {
    id: (eventLog.at(-1)?.id ?? 0) + 1,
    orderId: order.id,
    event,
    data: order,
  };
  eventLog.push(stored);
  for (const sub of subscribers) {
    if (sub.orderId === undefined) writeEvent(sub.res, event, order);
    else if (sub.orderId === order.id) {
      writeEvent(sub.res, event, order, stored.id);
      if (isFinal(order.status)) endStream(sub);
    }
  }
  await appendEvent(stored);
}

/** Diffuse une variation de stock aux abonnés du flux global. */
export function broadcastStock(product: Product): void {
  const event: StockEventName = "stock-updated";
  for (const sub of subscribers) {
    if (sub.orderId === undefined) writeEvent(sub.res, event, product);
  }
}
