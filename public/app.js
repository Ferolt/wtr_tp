const LABELS = { preparing: "En préparation", shipped: "Expédiée", delivered: "Livrée", cancelled: "Annulée" };
const NEXT = { preparing: "shipped", shipped: "delivered" };

const state = { users: new Map(), products: new Map(), orders: new Map() };
const $ = (id) => document.getElementById(id);

function cell(text) {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}

function renderProducts() {
  const tbody = $("products");
  tbody.replaceChildren();
  const select = $("productId");
  const selected = select.value;
  select.replaceChildren();
  for (const p of state.products.values()) {
    const tr = document.createElement("tr");
    tr.append(cell(p.id), cell(p.name), cell(p.stock));
    tbody.append(tr);
    select.append(new Option(`${p.name} (stock ${p.stock})`, p.id));
  }
  if (selected) select.value = selected;
}

function renderOrders() {
  const tbody = $("orders");
  tbody.replaceChildren();
  const orders = [...state.orders.values()].sort((a, b) => b.id - a.id);
  for (const o of orders) {
    const tr = document.createElement("tr");
    const status = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge ${o.status}`;
    badge.textContent = LABELS[o.status];
    status.append(badge);

    const actions = document.createElement("td");
    const next = NEXT[o.status];
    const advance = document.createElement("button");
    advance.textContent = next ? `→ ${LABELS[next]}` : "—";
    advance.disabled = !next;
    advance.onclick = () => changeStatus(o.id, next);
    const cancel = document.createElement("button");
    cancel.className = "secondary";
    cancel.textContent = "Annuler";
    cancel.disabled = o.status !== "preparing";
    cancel.onclick = () => changeStatus(o.id, "cancelled");
    const track = document.createElement("a");
    track.href = `/suivi.html?id=${o.id}`;
    track.target = "_blank";
    track.textContent = "Suivre";
    actions.append(advance, " ", cancel, " ", track);

    tr.append(
      cell(o.id),
      cell(state.users.get(o.userId)?.name ?? o.userId),
      cell(state.products.get(o.productId)?.name ?? o.productId),
      cell(o.quantity),
      status,
      actions,
    );
    tbody.append(tr);
  }
}

async function request(url, options) {
  const res = await fetch(url, options);
  const body = await res.json();
  if (!res.ok) throw new Error(`${res.status} — ${body.error}`);
  return body;
}

async function changeStatus(id, status) {
  $("error").textContent = "";
  try {
    await request(`/api/orders/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
  } catch (err) {
    $("error").textContent = err.message;
  }
}

$("order-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("error").textContent = "";
  try {
    await request("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: Number($("userId").value),
        productId: Number($("productId").value),
        quantity: Number($("quantity").value),
      }),
    });
  } catch (err) {
    $("error").textContent = err.message;
  }
});

async function load() {
  const [users, products, orders] = await Promise.all([
    request("/api/users"), request("/api/products"), request("/api/orders"),
  ]);
  for (const u of users) {
    state.users.set(u.id, u);
    $("userId").append(new Option(u.name, u.id));
  }
  for (const p of products) state.products.set(p.id, p);
  for (const o of orders) state.orders.set(o.id, o);
  renderProducts();
  renderOrders();
}

function listen() {
  const source = new EventSource("/api/events");
  const onOrder = (e) => {
    const order = JSON.parse(e.data);
    state.orders.set(order.id, order);
    renderOrders();
  };
  source.addEventListener("order-created", onOrder);
  source.addEventListener("order-status", onOrder);
  source.addEventListener("order-cancelled", onOrder);
  source.addEventListener("stock-updated", (e) => {
    const product = JSON.parse(e.data);
    state.products.set(product.id, product);
    renderProducts();
  });
  source.onopen = () => { $("conn").textContent = "● connecté"; };
  source.onerror = () => { $("conn").textContent = "○ reconnexion…"; };
}

load().then(listen);
