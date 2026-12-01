import { type Request, Router } from "express";
import { getOrders, getProducts, getUsers } from "./db";
import { onShipped } from "./delivery";
import { HttpError } from "./errors";
import { changeStatus, createOrder, findOrder, parseId, toEventData } from "./orders";
import {
  broadcastOrder,
  broadcastStock,
  endStream,
  eventsSince,
  isFinal,
  lastEventOf,
  openStream,
  writeEvent,
} from "./sse";

export const api = Router();

api.get("/users", async (_req, res) => {
  res.json(await getUsers());
});

api.get("/products", async (_req, res) => {
  res.json(await getProducts());
});

api.get("/orders", async (_req, res) => {
  res.json(await Promise.all((await getOrders()).map(toEventData)));
});

api.get("/orders/:id", async (req, res) => {
  res.json(await toEventData(await findOrder(parseId(req.params.id))));
});

api.post("/orders", async (req, res) => {
  const { order, product } = await createOrder(req.body);
  await broadcastOrder("order-created", await toEventData(order));
  if (product) broadcastStock(product);
  res.status(201).location(`/api/orders/${order.id}`).json(order);
});

api.patch("/orders/:id/status", async (req, res) => {
  const body: unknown = req.body;
  const status = typeof body === "object" && body !== null ? (body as Record<string, unknown>).status : undefined;
  if (status === undefined) throw new HttpError(400, "Champ obligatoire : status");
  const { order, product } = await changeStatus(parseId(req.params.id), status);

  if (order.status === "cancelled") {
    await broadcastOrder("order-cancelled", await toEventData(order));
    if (product) broadcastStock(product);
  } else {
    await broadcastOrder("order-status", await toEventData(order));
  }
  if (order.status === "shipped") await onShipped(order.id);
  res.json(order);
});

/** Flux SSE global : toutes les commandes et toutes les variations de stock. */
api.get("/events", (req, res) => {
  openStream(req, res);
});

/** Valeur de l'en-tête Last-Event-ID envoyé par le navigateur à la reconnexion (B1). */
function lastEventIdOf(req: Request): number | undefined {
  const raw = req.get("Last-Event-ID");
  const id = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(id) && id >= 0 ? id : undefined;
}

/** Flux SSE d'une commande : le serveur n'envoie que les événements de cette commande. */
api.get("/orders/:id/events", async (req, res) => {
  const order = await findOrder(parseId(req.params.id));
  const lastId = lastEventIdOf(req);

  if (lastId !== undefined) {
    // B1 : reconnexion après coupure → on renvoie uniquement les événements manqués de cette commande.
    const missed = eventsSince(order.id, lastId);
    if (isFinal(order.status) && missed.length === 0) {
      // B2 : commande terminée et rien de manqué → 204 : le navigateur arrête de se reconnecter.
      res.status(204).end();
      return;
    }
    const sub = openStream(req, res, order.id);
    for (const e of missed) writeEvent(sub.res, e.event, e.data, e.id);
    console.log(`[SSE] commande ${order.id} : reprise après l'id ${lastId}, ${missed.length} événement(s) rejoué(s)`);
    if (isFinal(order.status)) endStream(sub);
    return;
  }

  // Première connexion : état courant, avec les dates réelles de chaque statut.
  // Il porte l'id du dernier événement de la commande, pour qu'une reconnexion reprenne après lui.
  const last = lastEventOf(order.id);
  const snapshot = last ? last.data : await toEventData(order);
  const sub = openStream(req, res, order.id);
  writeEvent(sub.res, "order-snapshot", snapshot, last?.id);
  if (isFinal(order.status)) endStream(sub); // B2 : rien d'autre ne viendra
});

api.use((_req, _res) => {
  throw new HttpError(404, "Route inconnue");
});
