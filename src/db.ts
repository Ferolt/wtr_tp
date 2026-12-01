import { Config, JsonDB } from "node-json-db";
import type { StoredEvent } from "./sse";
import type { Order, Product, Status, User } from "./types";

/** Fichier JSON persistant (data/db.json), monté sur un volume Docker. */
const db = new JsonDB(new Config("data/db", true, true, "/"));

const SEED_USERS: User[] = [
  { id: 1, name: "Alice Martin", username: "alice", email: "alice@example.com" },
  { id: 2, name: "Bruno Petit", username: "bruno", email: "bruno@example.com" },
];

const SEED_PRODUCTS: Product[] = [
  { id: 1, name: "Clavier mécanique", stock: 10 },
  { id: 2, name: "Souris sans fil", stock: 5 },
  { id: 3, name: "Écran 27 pouces", stock: 3 },
];

/** Initialise la base au premier lancement (les données existantes sont conservées). */
export async function initDb(): Promise<void> {
  if (!(await db.exists("/users"))) await db.push("/users", SEED_USERS);
  if (!(await db.exists("/products"))) await db.push("/products", SEED_PRODUCTS);
  if (!(await db.exists("/orders"))) await db.push("/orders", []);
  if (!(await db.exists("/history"))) await db.push("/history", {});
  if (!(await db.exists("/events"))) await db.push("/events", []);
}

/**
 * Verrou simple : les opérations d'écriture s'exécutent l'une après l'autre,
 * ce qui évite par exemple de vendre deux fois le même stock.
 */
let queue: Promise<unknown> = Promise.resolve();
export function withLock<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export const getUsers = (): Promise<User[]> => db.getObject<User[]>("/users");
export const getProducts = (): Promise<Product[]> => db.getObject<Product[]>("/products");
export const getOrders = (): Promise<Order[]> => db.getObject<Order[]>("/orders");

export async function getUser(id: number): Promise<User | undefined> {
  return (await getUsers()).find((u) => u.id === id);
}

export async function getProduct(id: number): Promise<Product | undefined> {
  return (await getProducts()).find((p) => p.id === id);
}

export async function getOrder(id: number): Promise<Order | undefined> {
  return (await getOrders()).find((o) => o.id === id);
}

export async function saveProduct(product: Product): Promise<void> {
  const products = await getProducts();
  await db.push("/products", products.map((p) => (p.id === product.id ? product : p)));
}

export async function saveOrder(order: Order): Promise<void> {
  const orders = await getOrders();
  const exists = orders.some((o) => o.id === order.id);
  await db.push("/orders", exists ? orders.map((o) => (o.id === order.id ? order : o)) : [...orders, order]);
}

export async function nextOrderId(): Promise<number> {
  const orders = await getOrders();
  return orders.reduce((max, o) => Math.max(max, o.id), 0) + 1;
}

/** B1 : journal persistant des événements de commande (ids croissants). */
export const getEvents = (): Promise<StoredEvent[]> => db.getObject<StoredEvent[]>("/events");

export async function appendEvent(event: StoredEvent): Promise<void> {
  await db.push("/events[]", event);
}

/** Date réelle (ISO) de chaque passage de statut, par commande. */
export type StatusHistory = Partial<Record<Status, string>>;

export async function getHistory(orderId: number): Promise<StatusHistory> {
  return db.getObjectDefault<StatusHistory>(`/history/${orderId}`, {});
}

export async function setStatusDate(orderId: number, status: Status, date: string): Promise<void> {
  await db.push(`/history/${orderId}/${status}`, date);
}
