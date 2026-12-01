import {
  getHistory,
  getOrder,
  getProduct,
  getUser,
  nextOrderId,
  saveOrder,
  saveProduct,
  setStatusDate,
  withLock,
  type StatusHistory,
} from "./db";
import { HttpError } from "./errors";
import type { Order, Product, Status } from "./types";

/** F5 : délai entre l'expédition et la livraison automatique. */
export const DELIVERY_DELAY_MS = 20_000;

/**
 * Donnée envoyée dans les événements SSE de commande : la commande, la date réelle
 * de chacun de ses statuts et, si elle est expédiée, la date prévue de livraison.
 */
export type OrderEventData = Order & {
  history: StatusHistory;
  deliveryAt?: string;
};

export async function toEventData(order: Order): Promise<OrderEventData> {
  const history: StatusHistory = { preparing: order.createdAt, ...(await getHistory(order.id)) };
  const shippedAt = history.shipped;
  const deliveryAt =
    order.status === "shipped" && shippedAt
      ? new Date(Date.parse(shippedAt) + DELIVERY_DELAY_MS).toISOString()
      : undefined;
  return { ...order, history, deliveryAt };
}

const STATUSES: readonly Status[] = ["preparing", "shipped", "delivered", "cancelled"];

/** Transitions autorisées : une étape à la fois, annulation seulement en préparation. */
const TRANSITIONS: Record<Status, readonly Status[]> = {
  preparing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function parseId(raw: string): number {
  const id = Number(raw);
  if (!isPositiveInt(id)) throw new HttpError(400, "Identifiant invalide");
  return id;
}

export async function findOrder(id: number): Promise<Order> {
  const order = await getOrder(id);
  if (!order) throw new HttpError(404, `Commande ${id} introuvable`);
  return order;
}

export type OrderChange = { order: Order; product?: Product };

/** F2 : création d'une commande avec contrôle des champs, des références et du stock. */
export function createOrder(body: unknown): Promise<OrderChange> {
  return withLock(async () => {
    if (typeof body !== "object" || body === null) {
      throw new HttpError(400, "Corps JSON attendu : { userId, productId, quantity }");
    }
    const { userId, productId, quantity } = body as Record<string, unknown>;
    if (userId === undefined || productId === undefined || quantity === undefined) {
      throw new HttpError(400, "Champs obligatoires : userId, productId, quantity");
    }
    if (!isPositiveInt(userId)) throw new HttpError(400, "userId doit être un entier positif");
    if (!isPositiveInt(productId)) throw new HttpError(400, "productId doit être un entier positif");
    if (!isPositiveInt(quantity)) throw new HttpError(400, "quantity doit être un entier positif");

    if (!(await getUser(userId))) throw new HttpError(404, `Utilisateur ${userId} introuvable`);
    const product = await getProduct(productId);
    if (!product) throw new HttpError(404, `Produit ${productId} introuvable`);
    if (product.stock < quantity) {
      throw new HttpError(409, `Stock insuffisant pour « ${product.name} » (disponible : ${product.stock})`);
    }

    const updatedProduct: Product = { ...product, stock: product.stock - quantity };
    const order: Order = {
      id: await nextOrderId(),
      userId,
      productId,
      quantity,
      status: "preparing",
      createdAt: new Date().toISOString(),
    };
    await saveProduct(updatedProduct);
    await saveOrder(order);
    await setStatusDate(order.id, "preparing", order.createdAt);
    return { order, product: updatedProduct };
  });
}

/** F3 / F4 : changement de statut (avancement ou annulation avec restitution du stock). */
export function changeStatus(id: number, next: unknown): Promise<OrderChange> {
  return withLock(async () => {
    if (!isStatus(next)) throw new HttpError(400, `status doit valoir : ${STATUSES.join(", ")}`);
    const order = await findOrder(id);
    if (!TRANSITIONS[order.status].includes(next)) {
      throw new HttpError(409, `Transition impossible : ${order.status} → ${next}`);
    }

    const updated: Order = { ...order, status: next };
    let product: Product | undefined;
    if (next === "cancelled") {
      const current = await getProduct(order.productId);
      if (current) {
        product = { ...current, stock: current.stock + order.quantity };
        await saveProduct(product);
      }
    }
    await saveOrder(updated);
    await setStatusDate(updated.id, next, new Date().toISOString());
    return { order: updated, product };
  });
}
