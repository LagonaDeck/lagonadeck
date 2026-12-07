<p align="center">
  <img src="frontend/public/logo.png" alt="LagonaDeck — Buy · Manage · Resell" width="380" />
</p>

# LagonaDeck

**LagonaDeck** est une application ERP destinée aux particuliers et professionnels qui achètent et revendent des cartes à collectionner **TCG (Trading Card Games)** dans une logique de _flipping_.

L'objectif de LagonaDeck est de centraliser l'ensemble du cycle de vie d'une carte, depuis son acquisition jusqu'à sa revente, tout en permettant de suivre précisément le stock, les coûts, les prix du marché et la rentabilité.

L'application permet notamment de gérer les achats de cartes par lots, de répartir dynamiquement le coût d'un lot entre les différentes cartes, de suivre l'évolution du stock, d'enregistrer les ventes et de calculer automatiquement les marges et les bénéfices.

LagonaDeck intègre également un système de **workspaces multi-utilisateurs**, permettant à plusieurs personnes de gérer un même inventaire tout en conservant une séparation claire entre différents espaces de travail.

Les données du marché peuvent être utilisées afin de comparer le coût d'acquisition d'une carte à sa valeur actuelle et ainsi faciliter les décisions de vente.

## Fonctionnalités principales

- Gestion des utilisateurs et des workspaces (groupes, permissions, invitations)
- Catalogue Pokémon (TCGdex) avec les prix Cardmarket et leur historique
- Gestion des achats et des lots
- Allocation dynamique du coût d'acquisition d'un lot
- Gestion et suivi du stock
- Gestion des ventes et des frais associés
- Calcul des marges et des bénéfices
- Tableau de bord personnalisable : valeur du stock, capital investi et
  immobilisé, bénéfice potentiel, stock dormant
- Notifications dans l'application et par e-mail : stock inactif depuis plus
  de 90 jours, produit en forte hausse par rapport à sa moyenne sur 30 jours,
  résumé du mois (ventes, achats, valeur du stock)

À venir : ROI et analyse des performances, photos des cartes.

## Architecture

Schémas, rôles des services, flux et limites :
[docs/architecture.md](docs/architecture.md).

Un projet indépendant par dossier, sans monorepo ni lib partagée :

```text
frontend/           Angular, appelle uniquement l'api-gateway
api-gateway/        NestJS, seul point d'entrée HTTP (sans base)
identity-service/   NestJS + Prisma : utilisateurs
inventory-service/  NestJS + Prisma : catalogue Pokémon (TCGdex, prix Cardmarket), stock des organisations
purchase-service/   NestJS + Prisma : achats et lots, répartition de leur coût entre les exemplaires
sales-service/      NestJS + Prisma : ventes, sortie du stock et marge sur le coût d'achat
notification-service/ NestJS + Prisma : notifications de l'app, reçues de RabbitMQ
mail-service/       Python + FastAPI, sans base : envoi des e-mails par SMTP (Mailpit en dev), lus dans RabbitMQ
scheduler/          NestJS, sans base ni API : publie les tâches planifiées dans RabbitMQ
```

Communication entre services :

- **Synchrone** (l'appelant a besoin de la réponse) : `fetch` natif avec
  `signal: AbortSignal.timeout(5000)`, URL en variable d'env (`SERVICE_X_URL`).
- **Asynchrone** (événements, traitements longs) : RabbitMQ via
  `@nestjs/microservices`, une file durable par consumer, ack manuel après
  traitement, `eventId` (`crypto.randomUUID()`) pour ignorer un doublon.
  identity et notification-service envoient ainsi leurs e-mails à mail-service
  (file `mail-service`), le
  scheduler demande la synchro du catalogue et la recherche des alertes (stock
  inactif, hausse de prix) à inventory (file `inventory-service`), qui publie ses alertes à
  notification-service (file `notification-service`), et le résumé du mois à
  notification-service.

## Démarrage

```bash
make docker-dev-up-rebuild   # arrêt : make docker-dev-down
```

Lance le frontend (4200), l'api-gateway (3000), identity-service (3001),
inventory-service (3002), purchase-service (3003), sales-service (3004), notification-service (3005), mail-service (3007) et le scheduler en hot reload,
avec un Postgres par service, RabbitMQ (interface sur
http://localhost:15672, lagonadeck / lagonadeck) et Mailpit, qui garde
tous les e-mails envoyés (http://localhost:8025). Les migrations Prisma sont appliquées au démarrage. Chaque
projet a son propre `compose.yaml` (service + sa base) : `docker compose up`
dans son dossier le lance seul. Après
un changement de dépendances : `docker compose -f dev.compose.yaml up --build --renew-anon-volumes`.

Stack de démo, avec les images de prod, le load balancing, l'autoscaling et
les replicas de base ([docs/deploiement-swarm.md](docs/deploiement-swarm.md)) :

```bash
make docker-swarm-deploy     # http://localhost:8000, Mailpit sur http://localhost:8026
make docker-swarm-lb         # charge l'API : instances et autoscaler en direct
```

Sans Docker, dans chaque dossier : `npm install`, `cp .env.example .env`, puis
`npm run start:dev` (frontend : `npm start`), `npm run build`, `npm test` et
`npm run lint`. mail-service se gère avec [uv](https://docs.astral.sh/uv/) :
`uv sync`, `cp .env.example .env`, un RabbitMQ local, puis
`uv run --env-file .env uvicorn app.main:app --reload --port 3007`,
`uv run pytest` et `uv run ruff check .`.

## Objectif du projet

LagonaDeck est réalisé dans le cadre d'un **projet académique en informatique** par une équipe de quatre développeurs.

Le projet a pour objectif de mettre en pratique plusieurs concepts de développement logiciel modernes :

- Architecture microservices
- API Gateway
- Communication asynchrone par événements (RabbitMQ)
- Database per Service, cohérence entre services par compensation
- Applications frontend/backend TypeScript (Angular, NestJS) et Python
- APIs REST
- Conteneurisation avec Docker, déploiement Docker Swarm avec load balancing,
  autoscaling et replicas de base
- Travail collaboratif avec Git et GitHub
- Intégration et tests automatisés

L'objectif n'est donc pas uniquement de développer un gestionnaire de cartes TCG, mais de construire une application complète permettant d'expérimenter une **architecture distribuée réaliste** sur un domaine métier concret.

## Licence

Ce dépôt est public uniquement aux fins de consultation. Tous droits réservés.
Aucune permission d'utilisation, de copie, de téléchargement, de modification
ou de redistribution n'est accordée.
Voir [LICENSE](LICENSE).
