import { Router } from "express";
import { getOrders, getProducts, getUsers } from "./db";
import { HttpError } from "./errors";
import { changeStatus, createOrder, findOrder, parseId } from "./orders";

export const api = Router();

api.get("/users", async (_req, res) => {
  res.json(await getUsers());
});

api.get("/products", async (_req, res) => {
  res.json(await getProducts());
});

api.get("/orders", async (_req, res) => {
  res.json(await getOrders());
});

api.get("/orders/:id", async (req, res) => {
  res.json(await findOrder(parseId(req.params.id)));
});

api.post("/orders", async (req, res) => {
  const { order } = await createOrder(req.body);
  res.status(201).location(`/api/orders/${order.id}`).json(order);
});

api.patch("/orders/:id/status", async (req, res) => {
  const body: unknown = req.body;
  const status = typeof body === "object" && body !== null ? (body as Record<string, unknown>).status : undefined;
  if (status === undefined) throw new HttpError(400, "Champ obligatoire : status");
  const { order } = await changeStatus(parseId(req.params.id), status);
  res.json(order);
});

api.use((_req, _res) => {
  throw new HttpError(404, "Route inconnue");
});
