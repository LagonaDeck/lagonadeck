# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projet

LagonaDeck : ERP de flipping de cartes TCG. Pas de monorepo : chaque dossier
racine est un projet indépendant, avec son `package.json` (`pyproject.toml`
pour mail-service), son lockfile, son `Dockerfile` et son `compose.yaml`, sans
code partagé. Schémas, rôles des services, flux et limites :
`docs/architecture.md`.

**Stack** : TypeScript 6, Node 26, NestJS 11, Prisma 7 (PostgreSQL 17, driver
adapter `@prisma/adapter-pg`), Angular 22, jest + ts-jest, Prettier,
Docker Compose. mail-service : Python 3.14, FastAPI, uv, pytest, ruff.

**Structure** :

- `frontend/` : Angular CLI, application standalone. Icônes : `@lucide/angular`
  (`<svg lucideNomIcone>`), pas de SVG d'icône écrit à la main. Couleurs :
  tokens de `styles.css` en `light-dark()` (thème clair, sombre ou système via
  `data-theme` sur `<html>`), pas de couleur en dur hors des surfaces toujours
  sombres comme le menu de gauche. Rangement de `src/app/` et rôles des
  components, services et models : `frontend/docs/architecture.md`.
- `api-gateway/` : NestJS, seul point d'entrée HTTP, sans base. Routes
  `/api/auth` (signup, confirm-email et confirm-email/resend, login, refresh, me en GET et PATCH, me/password, me/dashboard-widgets en GET et PUT, logout) qui relaient identity et
  gèrent les cookies `session` et `refresh` (HttpOnly). `/api/organizations/**`
  est relayé tel quel à identity, sauf `/api/organizations/:id/inventory/**`
  et `/api/products/**` relayés à inventory, et
  `/api/organizations/:id/purchases/**` relayé à purchase et
  `/api/organizations/:id/sales/**` à sales, et `/api/notifications/**` à
  notification (`relay.ts`). La
  gateway est le seul endroit qui vérifie le cookie `session` (`authenticate`,
  via `/api/sessions/current`) : les services reçoivent l'utilisateur en
  en-têtes (`x-user-id`, `x-session-id`, `x-staff-permissions`), jamais le
  token ; les permissions restent dans les services.
- `identity-service/` : NestJS + Prisma, utilisateurs (`/api/users`), sessions
  (`/api/sessions`), organisations, groupes et invitations
  (`/api/organizations`).
- `inventory-service/` : NestJS + Prisma, catalogue Pokémon global
  (`/api/products`, TCGdex et Cardmarket) et stock de chaque organisation
  (`/api/organizations/:organizationId/inventory`).
- `purchase-service/` : NestJS + Prisma, achats de chaque organisation
  (`/api/organizations/:organizationId/purchases`).
- `sales-service/` : NestJS + Prisma, ventes de chaque organisation
  (`/api/organizations/:organizationId/sales`).
- `notification-service/` : NestJS + Prisma, notifications de l'app
  (`/api/notifications`), créées par les événements RabbitMQ de la file
  `notification-service`.
- `mail-service/` : Python + FastAPI, sans base ni route, consumer RabbitMQ
  (aio-pika) de la file `mail-service` : chaque événement `mail.send` envoie un
  template (`account-confirmation`, `workspace-invitation`, `stock-dormant`,
  `price-rising`, `monthly-report`) par SMTP ; Mailpit
  en dev.
- `scheduler/` : NestJS sans base ni API (`createApplicationContext`,
  `@nestjs/schedule`), une seule instance : publie les tâches planifiées dans
  RabbitMQ : `catalog.sync` au démarrage puis toutes les heures, `alerts.check`
  au démarrage puis chaque jour à 8 h (Paris), dans la file `inventory-service` ;
  `report.monthly` (le mois qui vient de finir) au démarrage puis le 1er à 8 h,
  dans la file `notification-service`.
- `autoscaler/` : script shell (image `docker:cli`) qui scale le stack Swarm de
  démo (`swarm.compose.yaml`). Stack, load balancing, replicas et autoscaling :
  `docs/deploiement-swarm.md`.

**Commandes** :

```bash
make                                 # = make help : tableaux des commandes par catégorie
make install                         # npm install dans chaque projet + hooks lefthook
make build                           # build des 8 projets
make test                            # tests du frontend, d'identity-service, inventory-service, purchase-service, sales-service, notification-service et mail-service
make format                          # Prettier sur tout le dépôt, ruff format pour mail-service
make lint                            # ESLint dans les 8 projets, ruff pour mail-service
make quality                         # make format puis make lint
make docker-dev-up-rebuild           # tout le système en arrière-plan (dev.compose.yaml fait un include: des composes des projets)
make docker-dev-down                 # arrête la stack
make docker-swarm-deploy             # stack Swarm de démo (images prod) : localhost:8000, Mailpit :8026
make docker-swarm-lb                 # charge l'API : load balancing et autoscaling visibles
```

Dans le dossier d'un projet :

```bash
npm run start:dev                    # frontend : npm start
npm run build                        # services : prisma generate && nest build → dist/main.js
npm test                             # frontend (Vitest), identity-service, inventory-service, purchase-service, sales-service, notification-service
npm run lint                         # ESLint (services Prisma : prisma generate d'abord)
npx jest src/user.service.spec.ts    # un fichier de test (après un premier npx prisma generate)
npx jest -t "nom du test"            # un test par nom
npm run db:migrate                   # prisma migrate dev
docker compose up                    # ce service seul, avec sa base
```

Dans `mail-service/` (uv ; sans uv, les cibles make l'ignorent en local) :

```bash
uv sync                              # dépendances dans .venv
uv run pytest                        # tests
uv run ruff check . && uv run ruff format .
```

Lefthook (`lefthook.yml`) : Prettier sur les fichiers indexés au pre-commit,
`make lint build test` au pre-push. ESLint (un `eslint.config.mjs` par projet,
typescript-eslint en `recommendedTypeChecked`, angular-eslint pour le
frontend) ne porte aucune règle de style : c'est le rôle de Prettier. Il n'y a
pas de script de type-check : le type-check passe par `npm run build`. La CI
lance Prettier, ESLint (`npm ci && npm run lint`), puis
`npm ci && npm run build && npm test --if-present` dans chaque projet ; pour
mail-service, ruff puis pytest via uv.

**Patterns** :

- **Organisation de `src/`** : `main.ts` déclare l'`AppModule` et le bootstrap
  (prefix `api`, `ValidationPipe` en whitelist + forbidNonWhitelisted, Swagger
  sur `/api/docs`). Un fichier par rôle : `*.controller.ts`, `*.service.ts`,
  et tous les DTO dans `*.dto.ts`. Pas de modules Nest intermédiaires.
  inventory-service, purchase-service et sales-service sont à plat ; identity-service range chaque domaine dans un
  dossier (`user/`, `session/`, `organization/`), avec `models/dtos/` et
  `utils/`.
- **tsconfig des services Prisma** : `tsconfig.json` inclut les specs (pour
  ESLint et l'IDE), `tsconfig.build.json` les exclut du `nest build`.
- **Prisma** :
  - le client est généré dans `src/generated/prisma` (gitignoré) ;
  - il est fourni par une factory `{ provide: PrismaClient }` dans `main.ts`
    et injecté avec `@Inject(PrismaClient)` ;
  - dans les specs, on le mocke avec `useValue` ;
  - `READ_REPLICA` : client des lectures qui tolèrent un léger retard, sur
    `DATABASE_REPLICA_URL` ; sans elle (dev, tests), c'est le master.
- **Erreurs Prisma** : elles sont traduites en HTTP sans pré-contrôle
  (`P2002` → 409, `P2025` → 404).
- **Jest et `module: nodenext`** : le `moduleNameMapper` jest gère les imports
  `.js` du client généré. Dans les specs, utiliser `jest.requireActual` plutôt
  que `import()` dynamique.
- **Variables d'env** :
  - au runtime, `.env` est chargé par `node --env-file-if-exists=.env` ;
  - `prisma.config.ts` utilise `process.loadEnvFile()`.
- **identity** :
  - mots de passe hachés avec `crypto.scrypt` et un salt aléatoire stocké dans
    `User.salt` ;
  - routes authentifiées par `SessionGuard` (`x-user-id` transmis par la
    gateway) et `@CurrentUserId()` ; seule `/api/sessions/current` lit le token
    en `Bearer` ;
  - `findSession` lit la replica (`READ_REPLICA`), puis le master si la session
    n'y est pas encore ; les autres lectures restent sur le master ;
  - tout accès à une organisation passe par `OrganizationAccessService`
    (`getPermissions`, `requirePermission`) au début de la méthode de service :
    404 pour un non-membre, 403 sans la permission ; seule exception,
    `/api/internal/organizations` (ids de toutes les organisations, puis nom et
    adresse des membres de l'une), sans utilisateur, pour les autres services :
    la gateway ne relaie pas `/api/internal` ;
  - permissions = enum Prisma `Permission`, union des groupes du membre ; le
    groupe Owner les a toutes sans les stocker et n'est modifiable par aucune
    route (un seul propriétaire par organisation) ;
  - on n'accorde à un groupe que des permissions qu'on possède ;
  - un utilisateur fait partie de 3 organisations au plus (verrou sur sa ligne
    `User` à la création et à l'acceptation d'une invitation) ;
  - on rejoint une organisation par une invitation acceptée ; une adresse
    sans compte reçoit une `EmailInvitation`, qui devient une invitation à la
    confirmation de l'adresse (le signup peut en choisir une, acceptée à la
    confirmation, sans organisation personnelle).
  - supprimer l'organisation ou en transférer la propriété (à un membre) est
    réservé au propriétaire (`requireOwner`), pas à une permission ;
  - équipe LagonaDeck : `User.staffPermissions` (enum `StaffPermission`,
    `CATALOG_MANAGE`), sur toute la plateforme et hors organisation, renvoyées
    par `/api/sessions/current` ; aucune route ne les accorde (la future section
    « Gestion LagonaDeck » le fera) ;
  - login bloqué 15 min après 5 échecs pour un même email
    (`LoginThrottleService`, en mémoire) ; sessions expirées et comptes jamais
    confirmés dont le lien a expiré (sauf s'ils sont membres d'une
    organisation) purgés toutes les heures par un `setInterval`.
- **inventory** (Pokémon uniquement) :
  - catalogue `Product` : une carte est identifiée par son set et son numéro,
    depuis TCGdex (archive `cards-database`, `tcgdexId` = `<langue>/<set>-<numéro>`,
    nom français, rareté, image, attaques) ; les produits scellés viennent de
    Cardmarket ; un utilisateur peut ajouter un produit absent (`MANUAL`) ;
  - `CardmarketProduct` copie les fichiers Cardmarket (`products_singles_6`,
    `products_nonsingles_6`, `price_guide_6`) : trend, low, moyennes 1/7/30
    jours, convertis d'euros en CHF au taux BCE du jour (sans taux, le price
    guide est en échec) ; toute l'app est en CHF ; le prix d'un produit vient du produit Cardmarket auquel il est lié ;
    chaque import du price guide ajoute un relevé du jour (`PriceSnapshot`),
    servi par `GET /api/products/:id/price-history` (365 jours) ;
  - lien carte → Cardmarket (`cardmarketLinks`) : seulement s'il est sûr, à
    partir des identifiants annoncés par TCGdex (parfois faux) : attaques
    identiques au nom Cardmarket, variante de base, une seule carte par produit.
    Sinon la carte reste sans prix, jamais avec un prix faux. Un lien saisi à la
    main (`PUT /api/products/:id/cardmarket`) n'est plus touché par la synchro ;
  - le catalogue est partagé : le modifier (lien Cardmarket, produit ajouté à la
    main) est réservé à l'équipe (`CATALOG_MANAGE`, `requireStaff`) ; un
    utilisateur le signale (`CatalogReport`, `POST /api/products/reports`, avec
    ou sans produit) et l'équipe traite les signalements dans la section
    « Gestion LagonaDeck » du frontend ;
  - `CatalogSyncService` : lancé par `catalog.sync` (`CatalogSyncController`,
    ack après la synchro, une seule instance le reçoit), un fichier n'est
    retéléchargé qu'après 24 h et s'il a changé (ETag) ; un fichier en échec
    n'écrit rien, les produits gardent leurs dernières données ;
  - recherche (`searchCondition`) : chaque mot commence un mot du nom (français
    ou anglais), du set ou du numéro (`searchText` normalisé, index trigram) ;
    dès 4 lettres, tolérance aux fautes (`pg_trgm`, seuil 0,45) ; classement par
    distance d'édition (`fuzzystrmatch`) ; elle lit la replica (`READ_REPLICA`) ;
  - l'accès passe par identity (`IdentityService`, avec `x-user-id`) :
    lecture pour un membre, écriture avec `INVENTORY_MANAGE` ;
  - le stock est fait d'exemplaires uniques, sans quantité : chaque ajout crée
    un `InventoryItem` (il aura son emplacement et ses photos) ;
  - ajout et retrait en lot (`POST` et `DELETE inventory/batch`, 100 au plus),
    en une requête, tout ou rien ; les ids du lot sont choisis par l'appelant,
    le retrait ignore ceux déjà retirés, sauf avec `requireAll` (409) ;
  - une carte à l'unité est brute (état obligatoire) ou gradée (société et note
    à la place de l'état) ; une carte gradée n'est pas valorisée au Price Trend ;
  - une carte à l'unité peut être une reverse (`InventoryItem.reverse`), refusée
    si TCGdex dit qu'elle n'existe pas en reverse (`Product.hasReverse`) ; elle
    vaut le `trendHolo` de son produit Cardmarket (`unitPrice`, même règle en
    SQL dans `summary`) ;
  - le frontend affiche « Pingoléon FB (SV 27) » puis « Vainqueurs Suprêmes -
    Empoleon FB - Cartes ».
- **purchase** :
  - un achat (souvent un lot) a un fournisseur, une date, un prix et des frais ;
    lecture pour un membre, écriture avec `PURCHASE_MANAGE` (et
    `INVENTORY_MANAGE`, vérifiée par inventory) ;
  - l'enregistrer crée ses exemplaires dans inventory en un lot
    (`InventoryService`, avec `x-user-id`), un par unité, puis l'achat ;
    purchase choisit leurs ids : si l'achat échoue, même sans réponse
    d'inventory, le lot est retiré du stock, et un retrait en échec est loggé ;
  - chaque `PurchaseLine` copie le produit et l'état de son exemplaire :
    l'achat reste lisible quand l'exemplaire quitte le stock ; le détail d'un
    achat demande à inventory lesquels y sont encore (`inStock`) ;
  - coût (`allocateCosts`, en centimes) : un coût unitaire saisi est gardé, le
    reste du prix et des frais est réparti au prorata du Price Trend du jour ;
    un exemplaire sans prix compte pour la moyenne des autres, et sans aucun
    prix, la part est égale ; les centimes d'arrondi vont aux plus grands
    restes ;
  - supprimer un achat retire ses exemplaires du stock (correction de saisie) ;
  - la fiche d'un exemplaire affiche son coût d'achat
    (`GET purchases/items/:inventoryItemId`, 404 hors achat) ; sales lit
    celui de plusieurs exemplaires (`GET purchases/items?ids=`) ;
  - un achat ne change plus après sa création : son détail et le coût d'un
    exemplaire sont lus sur la replica, puis sur le master s'ils n'y sont pas
    encore ;
  - capital immobilisé et bénéfice potentiel (`GET purchases/stock-summary`)
    croisent les coûts avec les prix de tout le stock (`GET inventory/prices`).
- **tableau de bord** (`overview/` du frontend) : widgets à afficher ou
  déplacer, choix gardés sur le compte pour suivre l'utilisateur d'un appareil
  à l'autre (`User.dashboardWidgets`, `me/dashboard-widgets`) ; la période
  filtre le capital investi (date d'achat), les produits acquis (date
  d'entrée au stock) et tous les widgets de ventes (date de vente) ; bénéfice
  réalisé, marge et ROI ne comptent que les exemplaires vendus au coût connu.
- **sales** :
  - une vente (un ou plusieurs exemplaires du stock) a un acheteur, une date,
    un prix et des frais ; lecture pour un membre, écriture avec `SALE_MANAGE`
    (et `INVENTORY_MANAGE`, vérifiée par inventory) ;
  - prix : un prix unitaire saisi est gardé, le reste est réparti au prorata
    du Price Trend du jour (même règle que le coût d'un achat) ; les frais au
    prorata du prix ;
  - chaque `SaleLine` copie le produit et l'état de son exemplaire, et son
    coût d'achat (`null` hors achat) ; la marge ne compte que les exemplaires
    au coût connu ;
  - la vente est enregistrée avant la sortie du stock : `SaleLine.inventoryItemId`
    unique empêche de vendre deux fois le même exemplaire (409) ; la sortie du
    stock est refusée si un exemplaire l'a déjà quitté (`requireAll`) ; si elle
    échoue, la vente est supprimée, et sans réponse d'inventory, les ids sont
    loggés ;
  - supprimer une vente remet ses exemplaires au stock avec leurs ids
    (correction de saisie ou retour), sauf ceux qui y sont déjà et ceux dont
    l'achat a été supprimé depuis la vente ;
  - `GET sales/monthly` (chiffre d'affaires et marge par mois, mois sans vente
    omis) et `GET sales/items` (exemplaires vendus, les plus récents ou par
    marge) alimentent le tableau de bord ;
  - une vente ne change plus après sa création : son détail est lu sur la
    replica, puis sur le master s'il n'y est pas encore.
- **notification** :
  - une notification appartient à une organisation (`Notification`) : chaque
    membre la voit, un membre retiré ne la voit plus (ses organisations sont
    demandées à identity à chaque lecture) ;
  - `eventId` unique : un événement redonné par RabbitMQ ne crée pas de
    doublon ; une écriture en échec remet l'événement en file après 5 s ;
  - ouvrir la cloche du frontend marque tout comme lu (`ReadCursor.readUntil`,
    un par utilisateur) ; pas de replica, une notification lue ne doit pas
    réapparaître non lue ;
  - stock inactif (`alerts.check`, `AlertService` d'inventory) : un exemplaire
    au stock depuis plus de 90 jours entiers, comme le widget « Stock
    dormant », est marqué (`InventoryItem.dormantAlertedAt`) et signalé une
    seule fois, en une requête ; un `stock.dormant` par organisation ;
  - hausse de prix (même `alerts.check`) : un produit au stock dont le Price
    Trend dépasse l'`avg30` Cardmarket d'au moins 20 % et 2 CHF, signalé une
    fois par semaine au plus à une organisation (`PriceAlert`, upsert en une
    requête) ; un `price.rising` par organisation, 3 produits nommés au plus ;
  - e-mail de chaque alerte à chaque membre de l'organisation (`MailService`,
    `mail.send` sans attendre), adresses lues par la route interne d'identity
    avant d'enregistrer la notification : identity injoignable, l'événement
    revient avec ses e-mails ; un événement redonné n'envoie rien de plus ;
  - résumé du mois (`report.monthly`, `ReportService`) : pour chaque
    organisation, ventes et achats du mois et valeur du stock, lus par les
    routes `/api/internal/organizations/:id/{sales,purchases,inventory}/summary`
    (sans utilisateur, `totals` des services), puis notification et e-mail
    comme une alerte ; rien sans achat, vente ni stock ; un `eventId` tiré de
    l'organisation et du mois : un résumé redonné ou republié n'est pas renvoyé.
- **mail** :
  - les liens des e-mails sont construits par mail-service à partir de
    `APP_URL`, jamais reçus de l'appelant ; les valeurs saisies par les
    utilisateurs sont échappées dans le HTML ;
  - identity et notification publient `{ eventId, mail }` sans attendre
    (`MailService`, `ClientRMQ`) :
    un échec est journalisé et n'annule pas l'action ;
  - mail-service traite un message à la fois et l'ack après l'envoi ; un message
    invalide, impossible à construire ou refusé par le SMTP (5xx) est rejeté,
    une panne SMTP le remet en file après 5 s ;
  - la connexion attend que l'adresse soit confirmée (`User.emailConfirmedAt`,
    token haché dans `EmailConfirmation`, valable 24 h, renvoi au plus une fois
    par minute) ; organisations et invitations attendent la confirmation ;
  - une nouvelle adresse saisie dans le profil va dans `User.pendingEmail` et ne
    remplace `email` qu'à la confirmation : l'ancienne reste celle du compte ;
    un lien au plus par minute (429), et `pendingEmail` est oublié quand le
    lien expire.
- **Communication inter-services** (inventory, purchase, sales et
  notification → identity, purchase, sales et notification → inventory, sales
  et notification → purchase, notification → sales, en synchrone ; identity et
  notification → mail-service, scheduler → inventory et notification, inventory
  → notification en asynchrone ; le reste est cible) :
  - synchrone : `fetch` avec `signal: AbortSignal.timeout(5000)` et une URL en
    variable d'env `SERVICE_X_URL` ;
  - asynchrone : RabbitMQ via `@nestjs/microservices`, une file durable par
    consumer, `noAck: false`, ack manuel après traitement, `eventId` pour
    ignorer les doublons ;
  - tout appel entre la gateway et les services porte `x-internal-token`
    (`INTERNAL_TOKEN`) : `InternalGuard`, global dans identity, inventory,
    purchase, sales et notification, refuse les autres, sans quoi n'importe qui pourrait envoyer un
    `x-user-id` ;
  - pas de lib partagée en dessous de 3 services qui partagent le même contrat.
- **Docker** :
  - deux stages : `dev` (`npm ci`, build, `start:dev`) et `prod`
    (`npm ci --omit=dev`, `dist`, et `prisma/` pour `prisma migrate deploy` au
    démarrage, d'où `prisma` en `dependencies`) ; le frontend est servi par
    nginx en prod ;
    mail-service : `uv sync --locked` puis uvicorn (`--reload` en dev) ;
  - chaque compose de service déclare son propre Postgres (et Mailpit et
    RabbitMQ pour mail-service).
- **npm 11** : `allowScripts` n'autorise que `prisma` et `@prisma/engines`.

## Commentaires et lisibilité

1. Le code doit être lisible sans commentaire : noms clairs, fonctions simples et courtes.
2. Les commentaires expliquent uniquement le pourquoi, jamais le quoi.
3. Un commentaire long indique généralement que le code doit être simplifié.
4. Décrire uniquement l'état actuel du code. L'historique appartient à Git.
5. Pas de ticket, de code commenté ou de commentaire redondant. Exception : TODO.
6. JSDoc uniquement pour l'API publique, si elle apporte une information utile.
7. Les règles métier doivent être visibles dans les tests.
8. Tout commentaire modifié doit rester exact, sinon le supprimer.

## Développement

1. Toujours réutiliser les patterns existants du projet.
2. Garder le projet homogène.
3. Choisir la solution correcte la plus simple.
4. Éviter la sur-ingénierie et les abstractions prématurées.
5. Ne rien ajouter au cas où.
6. Faire le changement minimal nécessaire.
7. Ne pas refactorer du code hors scope.
8. Ne pas ajouter de dépendance si les outils existants suffisent.
9. Tester les comportements, pas l'implémentation.
10. Une correction de bug doit idéalement avoir un test de régression.
11. Avant de terminer, vérifier les tests, le lint, le type-check et le build disponibles (ici : `npm test`, `npm run lint`, `npm run build` et Prettier).
12. Si une solution plus simple existe, la préférer.
13. Ne jamais traduire les termes techniques établis. Conserver le vocabulaire de l'écosystème, de la documentation et du projet : `template`, `component`, `hook`, `middleware`, `handler`, `repository`, etc. Par exemple, ne pas remplacer `template` par « gabarit ».
14. Toujours utiliser les commandes make quand elles sont disponibles.
15. Une commande exécutée souvent doit devenir une cible make, dans le fichier de sa catégorie `make/<catégorie>.mk` (`##@ Catégorie` en tête, `cible: ## description` pour qu'elle apparaisse dans `make help`). Une nouvelle catégorie s'ajoute à l'`include` du `Makefile`.

Priorité : correction, cohérence, simplicité, lisibilité, extensibilité.
