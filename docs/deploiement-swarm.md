# Déploiement Docker Swarm (démo)

Le stack Swarm fait tourner LagonaDeck sur une seule machine, avec les images
de prod, pour montrer trois choses en démo :

- le **load balancing** : plusieurs instances d'un service se partagent les
  requêtes ;
- l'**autoscaling** : sous charge, des instances apparaissent puis se retirent ;
- la **réplication** : chaque base a un master, et une replica par instance du
  service qui la lit.

Tout est décrit dans [`swarm.compose.yaml`](../swarm.compose.yaml) et
l'autoscaler dans [`autoscaler/autoscale.sh`](../autoscaler/autoscale.sh).

## Lancer la démo

```bash
make docker-swarm-deploy   # construit les images et déploie (ou met à jour) le stack
make docker-swarm-status   # services et nombre d'instances
make docker-swarm-lb       # envoie la charge et affiche le tableau de bord
make docker-swarm-down     # supprime le stack, les données des bases restent
```

| Quoi              | Où                    |
| ----------------- | --------------------- |
| Application       | http://localhost:8000 |
| E-mails (Mailpit) | http://localhost:8026 |

`make docker-swarm-deploy` initialise Swarm s'il ne l'est pas. On le relance
après chaque modification du code : chaque déploiement construit les images
avec un tag unique (date et heure), et Swarm remplace les tasks sans coupure.

Dans Docker Desktop, les conteneurs sont groupés par service, avec leurs
bases : `lagonadeck-identity`, `lagonadeck-inventory`, `lagonadeck-purchase`,
`lagonadeck-sales`, `lagonadeck-notification`, `lagonadeck-api-gateway`, `lagonadeck-mail`, `lagonadeck-frontend`,
`lagonadeck-scheduler` et `lagonadeck-autoscaler`.

## Architecture

Au repos, chaque service a une instance. Les services marqués « 1 à 4 » sont
scalés par l'autoscaler, et chaque replica de base suit le nombre d'instances
de son service.

```mermaid
flowchart LR
  browser(["Navigateur"]) -->|"localhost:8000"| frontend

  subgraph gFront["lagonadeck-frontend"]
    frontend["frontend<br/>nginx"]
  end

  subgraph gGateway["lagonadeck-api-gateway"]
    gateway["api-gateway<br/>1 à 4"]
  end

  subgraph gIdentity["lagonadeck-identity"]
    identity["identity-service<br/>1 à 4"]
    identityDb[("identity-db<br/>master")]
    identityReplica[("identity-db-replica<br/>1 à 4")]
  end

  subgraph gInventory["lagonadeck-inventory"]
    inventory["inventory-service<br/>1 à 4"]
    inventoryDb[("inventory-db<br/>master")]
    inventoryReplica[("inventory-db-replica<br/>1 à 4")]
  end

  subgraph gPurchase["lagonadeck-purchase"]
    purchase["purchase-service<br/>1 à 4"]
    purchaseDb[("purchase-db<br/>master")]
    purchaseReplica[("purchase-db-replica<br/>1 à 4")]
  end

  subgraph gSales["lagonadeck-sales"]
    sales["sales-service<br/>1 à 4"]
    salesDb[("sales-db<br/>master")]
    salesReplica[("sales-db-replica<br/>1 à 4")]
  end

  subgraph gMail["lagonadeck-mail"]
    rabbitmq[["rabbitmq"]]
    mail["mail-service"]
    mailpit["mailpit<br/>localhost:8026"]
  end

  subgraph gNotification["lagonadeck-notification"]
    notification["notification-service<br/>1 à 4"]
    notificationDb[("notification-db<br/>master")]
  end

  subgraph gScheduler["lagonadeck-scheduler"]
    scheduler["scheduler<br/>1"]
  end

  frontend -->|"/api/"| gateway
  gateway --> identity
  gateway --> inventory
  gateway --> purchase
  gateway --> sales
  gateway --> notification
  inventory --> identity
  notification --> identity
  notification --> inventory
  notification --> purchase
  notification --> sales
  purchase --> identity
  purchase --> inventory
  sales --> identity
  sales --> inventory
  sales --> purchase

  identity --> identityDb
  identity --> identityReplica
  identityDb -. "streaming" .-> identityReplica
  inventory --> inventoryDb
  inventory --> inventoryReplica
  inventoryDb -. "streaming" .-> inventoryReplica
  purchase --> purchaseDb
  purchase --> purchaseReplica
  purchaseDb -. "streaming" .-> purchaseReplica
  sales --> salesDb
  sales --> salesReplica
  salesDb -. "streaming" .-> salesReplica
  notification --> notificationDb

  identity -->|"mail.send"| rabbitmq --> mail --> mailpit
  notification -->|"mail.send"| rabbitmq
  scheduler -->|"catalog.sync, alerts.check"| rabbitmq --> inventory
  scheduler -->|"report.monthly"| rabbitmq
  inventory -->|"stock.dormant, price.rising"| rabbitmq --> notification
```

L'autoscaler n'apparaît pas sur le schéma : il ne reçoit aucune requête, il
pilote Swarm par le socket Docker (voir [Autoscaling](#autoscaling)).

## Load balancing

Chaque service Swarm a une adresse virtuelle (VIP) : `api-gateway`,
`identity-service`, etc. Une connexion ouverte vers ce nom est envoyée à l'une
des instances. Rien à coder dans les services : ils s'appellent par leur nom,
comme en dev.

Pour voir qui a répondu, l'api-gateway ajoute l'en-tête `x-served-by` (nom de
la task, `api-gateway-1`, `api-gateway-2`…) et logge chaque requête.

```bash
curl -si http://localhost:8000/api/auth/me | grep -i x-served-by
```

### Une connexion vers la gateway sert 100 requêtes

nginx garde des connexions ouvertes vers la gateway (`keepalive`, dans
[`frontend/nginx.conf`](../frontend/nginx.conf)) et en ouvre une nouvelle toutes
les 100 requêtes.

- **Sans keepalive**, nginx ouvrait une connexion par requête. Sous charge, il
  épuisait ses ports locaux en environ 40 s (28 232 ports, chacun bloqué 60 s
  après usage), puis répondait 502.
- **Sans renouvellement**, les connexions resteraient sur l'instance qui
  existait à leur ouverture, et les nouvelles instances ne recevraient rien.

## Bases : master et replicas

Chaque service a son master (`identity-db`, `inventory-db`, `purchase-db`,
`sales-db`, `notification-db`) et, sauf notification-service, sa replica
(`<service>-db-replica`). Les écritures et la plupart des lectures vont
au master ; quelques lectures fréquentes vont à la replica.

### Vie d'une replica

```mermaid
flowchart TD
  start(["Nouvelle task de replica"]) --> copy["pg_basebackup -h $MASTER_HOST<br/>copie du master dans /tmp/pgdata"]
  copy -->|"master pas prêt"| wait["attente 1 s"] --> copy
  copy -->|"copie terminée"| standby["postgres en lecture seule<br/>(hot standby)"]
  standby --> health{"pg_isready ?"}
  health -->|"non"| health
  health -->|"oui"| vip["entre dans le load balancing<br/>de la replica"]
  vip --> stream["suit le master<br/>(streaming replication)"]
```

- La replica n'a pas de volume : chaque task repart d'une copie fraîche du
  master. Avec des bases de quelques dizaines de Mo, la copie prend quelques
  secondes.
- Le master autorise la réplication par sa config `pg_hba`
  ([`swarm/pg_hba.conf`](../swarm/pg_hba.conf)), montée en config Swarm. Une
  config Swarm ne se modifie pas : si le fichier change, renommer la config
  dans `swarm.compose.yaml`.
- Le master garde 256 Mo de WAL (`wal_keep_size`). Quand l'autoscaler crée
  trois replicas à la fois, leurs copies font recycler le WAL ; sans cette
  réserve, une replica tout juste copiée ne trouvait plus le WAL écrit pendant
  sa copie et restait figée, tout en se disant prête.

### Quelles lectures vont à la replica

La replica a un léger retard sur le master (quelques millisecondes en local).
Seules les lectures qui le tolèrent y vont :

| Service   | Lecture                                              | Si la donnée n'y est pas encore                                              |
| --------- | ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| identity  | `findSession`, appelée à chaque requête authentifiée | relue sur le master                                                          |
| inventory | recherche dans le catalogue                          | sans objet : un produit tout juste modifié peut arriver avec un léger retard |
| purchase  | détail d'un achat, coût d'un exemplaire              | relue sur le master                                                          |
| sales     | détail d'une vente                                   | relue sur le master                                                          |

Un achat ou une vente ne change plus après sa création : la replica en a la
même version que le master, ou ne l'a pas encore.

```mermaid
sequenceDiagram
  participant N as nginx
  participant G as api-gateway
  participant I as identity-service
  participant R as identity-db-replica
  participant M as identity-db (master)

  N->>G: GET /api/auth/me (cookie session)
  G->>I: GET /api/sessions/current
  I->>R: session par son token
  alt session répliquée
    R-->>I: session et utilisateur
  else session ouverte à l'instant
    R-->>I: rien
    I->>M: session par son token
    M-->>I: session et utilisateur
  end
  I-->>G: utilisateur
  G-->>N: 200, x-served-by
```

Dans le code, ces lectures passent par le client Prisma `READ_REPLICA`
(`src/read-replica.ts` de chaque service), construit sur
`DATABASE_REPLICA_URL`. Sans cette variable (dev, tests), `READ_REPLICA` est le
master : le code ne change pas selon l'environnement.

Une session inconnue (cookie invalide) n'est trouvée nulle part et part donc
aussi au master : la charge de démo, qui utilise un cookie invalide, sollicite
les deux bases d'identity.

## Autoscaling

Swarm ne scale pas tout seul : l'autoscaler est un script shell, dans un
conteneur qui a accès au socket Docker. Il applique la règle du HPA de
Kubernetes.

```mermaid
flowchart TD
  tick(["Toutes les 5 s"]) --> each["pour chaque service<br/>avec le label autoscale.max"]
  each --> cooldown{"scalé il y a<br/>moins de 20 s ?"}
  cooldown -->|"oui"| follow
  cooldown -->|"non"| cpu["CPU moyen de ses tasks<br/>démarrées depuis plus d'1 min"]
  cpu --> target["cible = ⌈instances × CPU / 20 %⌉<br/>entre 1 et autoscale.max"]
  target --> scale{"cible ≠ instances ?"}
  scale -->|"oui"| doScale["docker service scale"] --> follow
  scale -->|"non"| follow
  follow["pour chaque service avec le label<br/>autoscale.follow : autant d'instances<br/>que le service suivi"] --> tick
```

- `autoscale.max: 4` : api-gateway, identity-service, inventory-service,
  purchase-service, sales-service et notification-service.
- `autoscale.follow: <service>` : les quatre replicas de base.
- Une task démarrée depuis moins d'une minute est ignorée : son CPU est celui du
  démarrage (Node, migrations), pas de la charge.
- Le scheduler reste à 1 instance : il publie `catalog.sync` toutes les heures
  et `alerts.check` chaque matin dans la file `inventory-service`, et
  `report.monthly` le 1er dans la file `notification-service` ; RabbitMQ donne
  chaque événement à une seule task, quel que soit leur nombre.
- Réglages (variables d'env de l'autoscaler) : `INTERVAL=5`, `CPU_TARGET=20`,
  `COOLDOWN=20`.

Ses décisions sont dans ses logs :

```bash
docker service logs -f lagonadeck-swarm_autoscaler
```

## La démo de charge : `make docker-swarm-lb`

Le script ([`make/swarm-lb.sh`](../make/swarm-lb.sh)) envoie 60 000 requêtes,
100 à la fois (`LB_REQUESTS` et `LB_CONCURRENCY` pour changer), et rafraîchit
toutes les 2 s :

- le débit et la progression ;
- les requêtes par instance de l'api-gateway (barres) ;
- les instances de chaque service : ● en marche, ○ en démarrage, × en arrêt ;
- les dernières décisions de l'autoscaler.

Chaque requête est un `GET /api/auth/me` avec un cookie invalide : elle passe
par nginx, la gateway, identity-service et ses deux bases, et finit en 401.

```mermaid
sequenceDiagram
  participant L as make docker-swarm-lb
  participant S as Stack
  participant A as autoscaler

  L->>S: 60 000 requêtes, 100 à la fois
  Note over S: 1 instance par service, CPU élevé
  A->>S: après 1 min de chauffe : api-gateway et identity-service 1 → 4
  A->>S: identity-db-replica suit : 1 → 4
  Note over S: les requêtes se répartissent sur 4 gateways
  L-->>S: fin de la charge
  A->>S: CPU ≈ 0 % : tout revient à 1
  L->>L: total par instance de la gateway
```

Le script s'arrête quand tout est revenu à 1 instance (60 s au plus après la
charge), ou avec Ctrl+C.

## Redéployer sans coupure

À chaque `make docker-swarm-deploy`, Swarm remplace les tasks dont l'image ou la
config a changé :

```mermaid
sequenceDiagram
  participant S as Swarm
  participant N as Nouvelle task
  participant O as Ancienne task

  S->>N: démarre (start-first)
  N->>N: prisma migrate deploy, réessayé jusqu'à ce que la base réponde
  N->>N: node écoute son port
  S->>N: healthcheck OK (nc -z sur son port)
  S->>N: entre dans le load balancing
  S->>O: arrêt
```

- `start-first` : la nouvelle task démarre avant l'arrêt de l'ancienne.
- Le healthcheck garde une task hors du load balancing tant que Node n'écoute
  pas, et Swarm attend qu'elle soit prête avant d'arrêter l'ancienne.
- La migration est réessayée toutes les 2 s : une task qui démarre pendant que
  sa base redémarre attend au lieu de s'arrêter. Sans ça, Swarm mettait la
  mise à jour en pause et laissait tourner l'ancienne version à côté de la
  nouvelle.
- Les clients Prisma abandonnent une connexion qui ne s'ouvre pas en 5 s
  (`connectionTimeoutMillis`). Sans ce délai, après un redémarrage de la base,
  les connexions ouvertes pendant la coupure attendaient environ 2 minutes.

Les masters, eux, s'arrêtent avant de redémarrer (un seul volume) : changer la
définition d'un master coupe sa base quelques secondes. Un redéploiement qui ne
touche que le code ne les redémarre pas.

## Vérifier l'état

```bash
make docker-swarm-status                                  # instances par service
docker service ps lagonadeck-swarm_identity-service       # tasks et erreurs d'un service
docker service logs lagonadeck-swarm_identity-service     # logs de toutes ses tasks
```

Réplication, depuis le master puis depuis la replica :

```bash
docker exec $(docker ps -qf name=lagonadeck-swarm_identity-db.1) \
  psql -U lagonadeck -d app -c "select client_addr, state from pg_stat_replication"
docker exec $(docker ps -qf name=lagonadeck-swarm_identity-db-replica) \
  psql -U lagonadeck -d app -c "select pg_is_in_recovery()"
```

Une mise à jour bloquée se voit avec
`docker service inspect lagonadeck-swarm_<service> --format '{{.UpdateStatus.State}}'`
(`paused`) ; relancer `make docker-swarm-deploy` la reprend.

## Limites (démo locale)

- **Socket Docker** : l'autoscaler a tout le contrôle de Docker. Sur un vrai
  serveur, l'autoscaling se ferait hors du cluster.
- **Un seul master par base** : s'il s'arrête, les écritures s'arrêtent ; les
  replicas continuent de servir leurs lectures et se reconnectent à son retour.
- **Retrait d'une replica** : une requête en cours sur une replica que
  l'autoscaler retire échoue.
- **Throttle du login** en mémoire : avec plusieurs instances d'identity, chaque
  instance compte ses propres échecs.
