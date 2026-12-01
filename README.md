# Web Temps Réel — TP noté 1 : suivi de commandes en direct (SSE)

Dépôt Git : https://github.com/Ferolt/wtr_tp

Suivi de commandes en direct d'une boutique en ligne : les commandes sont créées et modifiées
par une API REST, et les pages se mettent à jour sans rechargement grâce aux **Server-Sent Events**
(codés à la main, sans bibliothèque).

Stack : Node.js 24, Express 5, TypeScript (strict, aucun `any`), JsonDB (`node-json-db`), HTML + JS simple.

## Lancement

Seul Docker est nécessaire :

```bash
docker compose up --build -d
```

L'application répond sur http://localhost:3000.

- http://localhost:3000/ : boutique (produits, stock en direct, création de commandes, changement de statut)
- http://localhost:3000/suivi.html?id=1 : page de suivi de la commande n°1

Les données sont stockées dans `data/db.json` (volume Docker `db-data`) et survivent à un redémarrage
(`docker compose restart`). Pour repartir de zéro : `docker compose down -v`.

Sans Docker (Node 18+) : `npm install && npm run dev`.

### Données initiales

| Utilisateurs        | Produits (stock)            |
| ------------------- | --------------------------- |
| 1 — Alice Martin    | 1 — Clavier mécanique (10)  |
| 2 — Bruno Petit     | 2 — Souris sans fil (5)     |
|                     | 3 — Écran 27 pouces (3)     |

## API REST

Toutes les routes sont préfixées par `/api`. Les corps sont en JSON. Chaque erreur renvoie
`{ "error": "message" }` avec le code HTTP adapté.

### `GET /api/users`
Liste des utilisateurs. **200**.

### `GET /api/products`
Liste des produits avec leur stock. **200**.

### Format d'une commande renvoyée (`OrderEventData`)
Les routes de lecture et les événements SSE de commande renvoient le type `Order`, complété par
les dates réelles de chaque statut et, si la commande est expédiée, la date prévue de livraison :

```json
{
  "id": 12, "userId": 2, "productId": 2, "quantity": 1, "status": "shipped",
  "createdAt": "2026-12-01T13:37:08.120Z",
  "history": { "preparing": "2026-12-01T13:37:08.120Z", "shipped": "2026-12-01T13:37:08.300Z" },
  "deliveryAt": "2026-12-01T13:37:28.300Z"
}
```

Le compte à rebours des pages est calculé à partir de `deliveryAt` : il est juste même si la page
est ouverte après l'expédition.

### `GET /api/orders`
Liste de toutes les commandes (y compris annulées). **200**.

### `GET /api/orders/:id`
Une commande.
- **200** : la commande (avec `history` et `deliveryAt`)
- **400** : identifiant invalide (pas un entier positif)
- **404** : commande introuvable

### `POST /api/orders`
Crée une commande et décrémente le stock du produit.

```json
{ "userId": 1, "productId": 3, "quantity": 2 }
```

- **201** : commande créée (statut `preparing`), en-tête `Location: /api/orders/:id`
- **400** : JSON invalide, champ manquant, ou champ qui n'est pas un entier positif
- **404** : utilisateur ou produit introuvable
- **409** : stock insuffisant

### `PATCH /api/orders/:id/status`
Fait avancer ou annule une commande.

```json
{ "status": "shipped" }
```

Transitions autorisées (une étape à la fois, sans retour en arrière) :

| Statut actuel | Statut demandé possible      |
| ------------- | ---------------------------- |
| `preparing`   | `shipped`, `cancelled`       |
| `shipped`     | `delivered`                  |
| `delivered`   | aucun                        |
| `cancelled`   | aucun                        |

L'annulation rend la quantité au stock du produit. 20 secondes après le passage à `shipped`,
le serveur passe automatiquement la commande à `delivered` (y compris après un redémarrage).
Les pages n'offrent pas de bouton « livrer » : la livraison est faite uniquement par le serveur
(le passage manuel à `delivered` reste possible par l'API).

- **200** : commande mise à jour
- **400** : identifiant invalide, `status` manquant ou inconnu
- **404** : commande introuvable
- **409** : transition interdite (ex. `preparing → delivered`, annulation d'une commande expédiée)

### Autres routes `/api/*`
- **404** : route inconnue

## Flux temps réel (SSE)

### `GET /api/events` : flux global
Reçoit tous les événements :

| Événement         | Donnée           | Quand                                           |
| ----------------- | ---------------- | ----------------------------------------------- |
| `order-created`   | `OrderEventData` | création d'une commande                         |
| `order-status`    | `OrderEventData` | passage à `shipped` ou `delivered` (auto incl.) |
| `order-cancelled` | `OrderEventData` | annulation                                      |
| `stock-updated`   | `Product`  | variation de stock (création, annulation)     |

### `GET /api/orders/:id/events` : flux d'une commande
Le serveur n'envoie à cet abonné **que** les événements de cette commande (`order-status`,
`order-cancelled`) ; le tri est fait côté serveur. À l'ouverture, un événement `order-snapshot`
donne l'état courant avec l'historique daté. **404** si la commande n'existe pas.

Un abonné est retiré de la liste dès que sa connexion se ferme (changement de page, fermeture
d'onglet) : voir les logs `[SSE] abonné retiré` du serveur.

### Bonus du flux

- **B1 — reprise après coupure :** chaque événement de commande reçoit un `id` croissant et est
  conservé dans JsonDB (`/events`). Sur le flux d'une commande, les événements portent leur `id`
  (le `order-snapshot` porte celui du dernier événement de la commande). À la reconnexion, le
  navigateur envoie `Last-Event-ID` ; le serveur renvoie alors uniquement les événements **de cette
  commande** postérieurs à cet id, sans renvoyer de snapshot (log `[SSE] commande N : reprise après
  l'id X`).
- **B2 — fin du flux :** dès que la commande est livrée ou annulée, le serveur envoie un événement
  `end` puis ferme la connexion ; la page appelle `EventSource.close()`. Si le navigateur se
  reconnecte malgré tout à une commande terminée sans rien avoir manqué, le serveur répond **204**,
  ce qui arrête définitivement les reconnexions.
- **B3 — délai de reconnexion :** chaque flux commence par `retry: 5000`.
- **B4 — proxy à 30 s :** un commentaire `: ping` est envoyé toutes les 15 s sur chaque flux, la
  connexion n'est donc jamais inactive 30 s.

## Avancement

### Exigences
- [x] F1 : 3 produits, 2 utilisateurs, persistance JsonDB
- [x] F2 : création de commande avec validation et contrôle du stock
- [x] F3 : avancement d'un statut à la fois, sans retour arrière
- [x] F4 : annulation en préparation uniquement, stock rendu
- [x] F5 : livraison automatique 20 s après l'expédition
- [x] F6 : API REST documentée avec codes d'erreur
- [x] F7 : diffusion SSE nommée, commandes et stock distincts
- [x] F8 : retrait des abonnés à la déconnexion
- [x] F9 : page de suivi mise à jour en direct
- [x] F10 : tri des événements fait par le serveur

### Bonus
- [x] B1 : récupération des événements manqués après coupure
- [x] B2 : fin du flux après livraison / annulation
- [x] B3 : délai de reconnexion de 5 s imposé par le serveur
- [x] B4 : maintien de la connexion derrière un proxy (30 s)

Toutes les exigences et tous les bonus sont terminés.

## Structure

```
src/
  server.ts    point d'entrée Express
  types.ts     types User, Product, Order, Status
  db.ts        persistance JsonDB + verrou d'écriture
  orders.ts    règles métier (création, transitions, annulation)
  routes.ts    routes REST et SSE
  sse.ts       gestion des abonnés et diffusion des événements
  delivery.ts  livraison automatique (F5)
  errors.ts    HttpError et middleware d'erreur
public/        pages HTML/JS servies par Express
```
