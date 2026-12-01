import { Router } from "express";
import { getOrders, getProducts, getUsers } from "./db";
import { onShipped } from "./delivery";
import { HttpError } from "./errors";
import { changeStatus, createOrder, findOrder, parseId, toEventData } from "./orders";
import { broadcastOrder, broadcastStock, openStream, writeEvent } from "./sse";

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
  broadcastOrder("order-created", await toEventData(order));
  if (product) broadcastStock(product);
  res.status(201).location(`/api/orders/${order.id}`).json(order);
});

api.patch("/orders/:id/status", async (req, res) => {
  const body: unknown = req.body;
  const status = typeof body === "object" && body !== null ? (body as Record<string, unknown>).status : undefined;
  if (status === undefined) throw new HttpError(400, "Champ obligatoire : status");
  const { order, product } = await changeStatus(parseId(req.params.id), status);

  if (order.status === "cancelled") {
    broadcastOrder("order-cancelled", await toEventData(order));
    if (product) broadcastStock(product);
  } else {
    broadcastOrder("order-status", await toEventData(order));
  }
  if (order.status === "shipped") await onShipped(order.id);
  res.json(order);
});

/** Flux SSE global : toutes les commandes et toutes les variations de stock. */
api.get("/events", (req, res) => {
  openStream(req, res);
});

/** Flux SSE d'une commande : le serveur n'envoie que les événements de cette commande. */
api.get("/orders/:id/events", async (req, res) => {
  const order = await findOrder(parseId(req.params.id));
  const sub = openStream(req, res, order.id);
  // État courant à l'ouverture, avec les dates réelles de chaque statut
  writeEvent(sub.res, "order-snapshot", await toEventData(order));
});

api.use((_req, _res) => {
  throw new HttpError(404, "Route inconnue");
});
