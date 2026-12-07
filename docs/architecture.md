# Architecture de LagonaDeck

LagonaDeck est un ERP de flipping de cartes Pokémon : achats en lots, stock à
l'exemplaire, ventes et marges. L'application suit une architecture
microservice : un service par domaine, chacun avec sa base, derrière une API
gateway. Le déploiement de démo (load balancing, autoscaling, replicas) est
décrit dans [deploiement-swarm.md](deploiement-swarm.md).

## Vue d'ensemble

```mermaid
flowchart TB
  browser["Navigateur"] --> frontend["frontend<br/>Angular, servi par nginx"]
  frontend -->|"/api/"| gateway["api-gateway<br/>NestJS, sans base"]

  subgraph gIdentity["identity"]
    identity["identity-service<br/>comptes, sessions,<br/>organisations"]
    identityDb[("identity-db")]
  end
  subgraph gInventory["inventory"]
    inventory["inventory-service<br/>catalogue, stock"]
    inventoryDb[("inventory-db")]
  end
  subgraph gPurchase["purchase"]
    purchase["purchase-service<br/>achats"]
    purchaseDb[("purchase-db")]
  end
  subgraph gSales["sales"]
    sales["sales-service<br/>ventes"]
    salesDb[("sales-db")]
  end

  gateway --> identity
  gateway --> inventory
  gateway --> purchase
  gateway --> sales
  identity --> identityDb
  inventory --> inventoryDb
  purchase --> purchaseDb
  sales --> salesDb

  subgraph gNotification["notification"]
    notification["notification-service<br/>notifications de l'app"]
    notificationDb[("notification-db")]
  end
  gateway --> notification
  notification --> notificationDb

  subgraph gMail["mail"]
    rabbitmq[["RabbitMQ"]] --> mail["mail-service<br/>Python + FastAPI"] --> smtp["SMTP<br/>Mailpit en local"]
  end
  identity -.->|"mail.send"| rabbitmq
  notification -.->|"mail.send"| rabbitmq
  scheduler["scheduler<br/>tâches planifiées"] -.->|"catalog.sync<br/>alerts.check<br/>report.monthly"| rabbitmq
  rabbitmq -.-> inventory
  inventory -.->|"stock.dormant<br/>price.rising"| rabbitmq
  rabbitmq -.-> notification

  inventory -->|"synchro du catalogue"| external["TCGdex, Cardmarket, BCE"]
```

Flèche pleine : appel HTTP synchrone. Flèche pointillée : événement publié
dans RabbitMQ.

Les services métier s'appellent aussi entre eux, en HTTP :

```mermaid
flowchart LR
  sales["sales-service"] --> purchase["purchase-service"]
  sales --> inventory["inventory-service"]
  purchase --> inventory
  sales --> identity["identity-service"]
  purchase --> identity
  inventory --> identity
  notification["notification-service"] --> identity
  notification --> sales
  notification --> purchase
  notification --> inventory
```

## Services et rôles

| Service              | Techno               | Base       | Port (dev) | Rôle                                                                                                    |
| -------------------- | -------------------- | ---------- | ---------- | ------------------------------------------------------------------------------------------------------- |
| frontend             | Angular 22, nginx    | —          | 4200       | Interface ; en prod, nginx sert l'application et relaie `/api/` à la gateway                            |
| api-gateway          | NestJS 11            | —          | 3000       | Seul point d'entrée HTTP : cookies de session, authentification, routage vers les services              |
| identity-service     | NestJS 11, Prisma 7  | PostgreSQL | 3001       | Comptes, confirmation d'e-mail, sessions, organisations, groupes, permissions, invitations              |
| inventory-service    | NestJS 11, Prisma 7  | PostgreSQL | 3002       | Catalogue Pokémon global (TCGdex, prix Cardmarket, historique) et stock de chaque organisation          |
| purchase-service     | NestJS 11, Prisma 7  | PostgreSQL | 3003       | Achats en lots, répartition du coût entre les exemplaires, capital immobilisé                           |
| sales-service        | NestJS 11, Prisma 7  | PostgreSQL | 3004       | Ventes, répartition du prix et des frais, marge sur le coût d'achat                                     |
| mail-service         | Python 3.14, FastAPI | —          | 3007       | Consumer RabbitMQ : envoie les e-mails (confirmation de compte, invitation, notifications) par SMTP     |
| notification-service | NestJS 11, Prisma 7  | PostgreSQL | 3005       | Notifications de l'app (stock inactif, hausse de prix, résumé du mois), lues ou non par chaque membre   |
| scheduler            | NestJS 11            | —          | —          | Publie les tâches planifiées dans RabbitMQ (`catalog.sync`, `alerts.check`, `report.monthly`), sans API |

Chaque dossier racine est un projet indépendant : son `package.json` (ou
`pyproject.toml`), son `Dockerfile`, son `compose.yaml`, sa base. Aucun code
n'est partagé entre les services.

## Stack technique

| Domaine     | Choix                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Langages    | TypeScript 6 (Node 26), Python 3.14                                    |
| Frontend    | Angular 22, components standalone, signals, icônes Lucide              |
| Services    | NestJS 11, Prisma 7 (driver adapter `pg`), FastAPI, aio-pika           |
| Données     | PostgreSQL 17 (une base par service)                                   |
| Messaging   | RabbitMQ 4                                                             |
| Conteneurs  | Docker, Docker Compose (dev), Docker Swarm (démo)                      |
| Qualité     | Jest, Vitest, pytest, ESLint, ruff, Prettier, Lefthook, GitHub Actions |
| Doc des API | Swagger sur `/api/docs` de chaque service                              |

## Communication entre services

### Une requête authentifiée

La gateway est le seul composant qui lit le cookie `session`. Elle le fait
vérifier par identity, puis transmet l'utilisateur au service en en-têtes. Les
services ne croient ces en-têtes que s'ils portent le token interne
(`x-internal-token`) : sans lui, n'importe qui pourrait envoyer un `x-user-id`.

```mermaid
sequenceDiagram
  participant B as Navigateur
  participant G as api-gateway
  participant I as identity-service
  participant P as purchase-service

  B->>G: GET /api/organizations/{id}/purchases (cookie session)
  G->>I: GET /api/sessions/current (Bearer token)
  I-->>G: utilisateur, permissions de l'équipe
  G->>P: GET .../purchases (x-internal-token, x-user-id)
  P->>I: permissions de l'utilisateur dans l'organisation
  I-->>P: permissions (404 si non-membre)
  P-->>G: achats
  G-->>B: achats
```

Les permissions restent dans les services : chacun demande à identity celles
de l'utilisateur dans l'organisation, puis décide (lecture pour un membre,
écriture avec `PURCHASE_MANAGE`, `SALE_MANAGE` ou `INVENTORY_MANAGE`).

### Appels synchrones

Quand l'appelant a besoin de la réponse : `fetch` natif, délai de 5 s, URL du
service en variable d'environnement.

| Appelant             | Appelé                                             | Pour                                                              |
| -------------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| api-gateway          | tous                                               | relayer les requêtes du frontend                                  |
| inventory-service    | identity-service                                   | permissions                                                       |
| purchase-service     | identity-service                                   | permissions                                                       |
| purchase-service     | inventory-service                                  | créer et retirer les exemplaires d'un achat, prix du stock        |
| sales-service        | identity-service                                   | permissions                                                       |
| sales-service        | inventory-service                                  | lire, sortir et remettre les exemplaires vendus                   |
| sales-service        | purchase-service                                   | coût d'achat des exemplaires vendus                               |
| notification-service | identity-service                                   | organisations de l'utilisateur, dont il voit les notifications    |
| notification-service | identity-service                                   | organisations et adresse des membres à prévenir (`/api/internal`) |
| notification-service | sales-service, purchase-service, inventory-service | chiffres du résumé du mois (`/api/internal`)                      |

### Appels asynchrones (RabbitMQ)

Quand l'appelant n'attend pas le résultat. Une file durable par consumer :

| Événement        | Publié par             | File (consumer)        | Pour                                                           |
| ---------------- | ---------------------- | ---------------------- | -------------------------------------------------------------- |
| `mail.send`      | identity, notification | `mail-service`         | envoyer un e-mail                                              |
| `catalog.sync`   | scheduler              | `inventory-service`    | synchroniser le catalogue, toutes les heures                   |
| `alerts.check`   | scheduler              | `inventory-service`    | chercher le stock inactif et les hausses de prix, chaque matin |
| `report.monthly` | scheduler              | `notification-service` | résumer le mois qui vient de finir, le 1er                     |
| `stock.dormant`  | inventory              | `notification-service` | notifier une organisation de son stock inactif                 |
| `price.rising`   | inventory              | `notification-service` | notifier une organisation d'une hausse de prix                 |

identity publie `mail.send` sans attendre, et mail-service le consomme :

```mermaid
sequenceDiagram
  participant I as identity-service
  participant Q as RabbitMQ (file mail-service)
  participant M as mail-service
  participant S as SMTP

  I->>Q: mail.send { eventId, mail } (sans attendre)
  Note over I: un échec de publication est loggé<br/>et n'annule pas le signup
  Q->>M: message
  M->>M: eventId déjà vu ? ignoré
  M->>S: e-mail (template, liens construits avec APP_URL)
  alt envoyé
    M->>Q: ack
  else panne SMTP
    M->>Q: nack, remis en file après 5 s
  else message invalide ou refusé (5xx)
    M->>Q: rejet
  end
```

Le scheduler publie `catalog.sync` au démarrage puis toutes les heures.
Quand inventory a plusieurs instances, RabbitMQ donne l'événement à une seule :
la synchro ne tourne pas dans chaque instance. L'ack attend la fin de la
synchro ; si l'instance s'arrête avant, l'événement passe à une autre. Un
doublon ne coûte rien : un fichier n'est retéléchargé qu'après 24 h.

### Une alerte de stock inactif

```mermaid
sequenceDiagram
  participant T as scheduler
  participant V as inventory-service
  participant Q as RabbitMQ
  participant N as notification-service
  participant I as identity-service
  participant B as Navigateur

  T->>Q: alerts.check (chaque matin, et au démarrage)
  Q->>V: une seule instance
  V->>V: marque les exemplaires qui passent 90 jours au stock,<br/>en une requête : chacun n'est signalé qu'une fois
  V->>Q: stock.dormant { eventId, organizationId, count, products }
  Q->>N: message
  N->>I: GET /api/internal/organizations/:id (nom, adresse des membres)
  N->>N: une notification par organisation (eventId unique : pas de doublon)
  alt identity ou base indisponible
    N->>Q: remis en file après 5 s
  end
  N->>Q: mail.send à chaque membre, si la notification est nouvelle
  B->>N: GET /api/notifications (toutes les minutes, via la gateway)
  N-->>B: notifications de ses organisations, lues ou non
```

Une notification appartient à l'organisation : chaque membre la voit, et un
membre retiré ne la voit plus. Ouvrir la cloche marque tout comme lu
(`ReadCursor.readUntil`, un par utilisateur).

Le même `alerts.check` cherche les hausses de prix : un produit au stock dont
le Price Trend dépasse sa moyenne Cardmarket sur 30 jours d'au moins 20 % et
2 CHF. Les moyennes viennent de Cardmarket, sans attendre que l'historique des
prix se remplisse. Un même produit n'est signalé qu'une fois par semaine à une
organisation (`PriceAlert`), et `price.rising` suit le même chemin que
`stock.dormant`.

Le 1er à 8 h, `report.monthly` donne le mois qui vient de finir. Pour chaque
organisation, notification-service lit les ventes et les achats du mois et la
valeur du stock (routes `/api/internal` de sales, purchase et inventory), puis
crée le résumé comme une alerte, avec ses e-mails. Une organisation sans achat,
vente ni stock n'en reçoit pas. L'`eventId` vient de l'organisation et du mois :
le scheduler le republie à chaque démarrage sans qu'un résumé parte deux fois.

## Cohérence entre services

Chaque service a sa base : un achat ou une vente touche deux bases sans
transaction commune. Une saga simple les garde cohérentes : chaque étape a sa
compensation, et l'appelant choisit les ids des exemplaires pour pouvoir
défaire ce qu'il a demandé, même sans réponse.

### Enregistrer un achat

```mermaid
sequenceDiagram
  participant P as purchase-service
  participant V as inventory-service
  participant D as purchase-db

  P->>P: choisit les ids des exemplaires
  P->>V: POST inventory/batch (un exemplaire par unité, tout ou rien)
  V-->>P: exemplaires créés, avec leur Price Trend
  P->>P: répartit le prix et les frais au prorata du Price Trend
  P->>D: enregistre l'achat et ses lignes
  alt l'achat échoue (ou inventory ne répond pas)
    P->>V: DELETE inventory/batch (ids choisis)
    Note over P: un retrait en échec est loggé
  end
```

### Enregistrer une vente

L'ordre est inverse : la vente est enregistrée d'abord, car l'unicité de
l'exemplaire dans les ventes empêche de vendre deux fois le même.

```mermaid
sequenceDiagram
  participant S as sales-service
  participant V as inventory-service
  participant P as purchase-service
  participant D as sales-db

  S->>V: exemplaires au stock ?
  S->>P: coût d'achat des exemplaires
  S->>D: enregistre la vente (exemplaire unique : 409 si déjà vendu)
  S->>V: DELETE inventory/batch (requireAll : tout ou rien)
  alt refus ou pas de réponse
    S->>D: annule la vente
    Note over S: sans réponse, les ids sont loggés
  end
```

Supprimer un achat retire ses exemplaires du stock ; supprimer une vente les y
remet, sauf ceux dont l'achat a été supprimé entre-temps.

## Données

| Base            | Contenu                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------- |
| identity-db     | `User`, `Session`, `EmailConfirmation`, `Organization`, membres, groupes, invitations           |
| inventory-db    | `Product`, `CardmarketProduct`, `PriceSnapshot`, `InventoryItem`, `CatalogReport`, `PriceAlert` |
| purchase-db     | `Purchase`, `PurchaseLine`                                                                      |
| sales-db        | `Sale`, `SaleLine`                                                                              |
| notification-db | `Notification`, `ReadCursor`                                                                    |

Une ligne d'achat ou de vente copie le produit et l'état de son exemplaire :
elle reste lisible quand l'exemplaire quitte le stock, sans appel à inventory.
Dans la stack de démo, chaque base métier a une replica en lecture seule
(streaming replication) pour les lectures fréquentes qui tolèrent un léger
retard. notification-db n'en a pas : une notification tout juste lue ne doit
pas réapparaître non lue.

## Déploiement

| Environnement | Commande                     | Contenu                                                                |
| ------------- | ---------------------------- | ---------------------------------------------------------------------- |
| Dev           | `make docker-dev-up-rebuild` | Docker Compose, hot reload, un Postgres par service, Mailpit           |
| Démo          | `make docker-swarm-deploy`   | Docker Swarm, images de prod, replicas de base, autoscaling sur le CPU |

La CI (GitHub Actions) lance Prettier, ESLint, puis le build et les tests de
chaque projet à chaque pull request.

## Limites et pistes d'amélioration

- **Achats et ventes en synchrone** : ils appellent inventory directement. Une panne d'inventory bloque les achats et les ventes. Publier des
  événements (exemplaire vendu, achat enregistré) découplerait les services.
- **Pas d'outbox** : si un service s'arrête entre deux étapes d'une saga, seul
  le log garde les ids à corriger à la main.
- **Permissions demandées à identity à chaque requête** : identity est sur le
  chemin de toutes les requêtes, sans cache.
- **État en mémoire** : le blocage du login après 5 échecs et les `eventId`
  déjà traités par mail-service sont propres à chaque instance.
- **Une seule machine en démo** : un master Postgres par service, sans
  bascule automatique ; Swarm ne remplace pas un cluster de plusieurs nœuds.
