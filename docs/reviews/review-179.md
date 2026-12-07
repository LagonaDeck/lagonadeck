# Revue — PR #179 : fix(auth): centralise l'authentification dans la gateway

- **Branche** : `fix/centralize-authentification-call` → `develop`
- **Auteur** : gael3243
- **Périmètre** : 53 fichiers, +715 / −419, 1 commit (`e4f97bf`)
- **Labels** : Tests réussis, Code Quality réussie
- **Revue du** : 2026-11-16 07:39

---

## 1. Vue d'ensemble

### Le contexte en une image

```
AVANT : chaque service revalide le token
  navigateur ─cookie session─▶ gateway ─Bearer token─▶ inventory ─Bearer─▶ identity /sessions/current
                                                                 └─Bearer─▶ identity /organizations/:id/me (SessionGuard → base)

APRÈS : la gateway valide une fois, les services font confiance aux en-têtes
  navigateur ─cookie session─▶ gateway ── authenticate ──▶ identity /sessions/current
                                  │
                                  └─ x-internal-token, x-user-id, x-session-id, x-staff-permissions
                                       ▼
                                   inventory ─ x-internal-token, x-user-id ─▶ identity /organizations/:id/me
                                       (InternalGuard global, puis @CurrentUser)
```

### Ce que fait la PR

- **Gateway** : `authenticate(cookies)` (`api-gateway/src/identity.ts`) lit le cookie `session` et appelle
  `/api/sessions/current`. Le résultat (`CurrentSession`) remplace le token dans `relay` et `fetchService`, qui
  envoient l'utilisateur en en-têtes et toujours `x-internal-token`.
- **identity** : `SessionGuard` ne lit plus la base, il recopie `x-user-id`. `@CurrentSessionId()` remplace
  `hashToken(bearerToken(...))` pour le changement de mot de passe. `/api/sessions/current` renvoie
  `{ sessionId, user }` (`CurrentSessionDto`) et reste la seule route qui lit le token.
- **inventory** : `current-user.ts` (`@CurrentUser()`, `requireStaff` sans appel HTTP) remplace
  `IdentityService.requireSession` / `requireStaff`. Les routes de lecture du catalogue ne reçoivent plus rien :
  la gateway a déjà authentifié.
- **purchase** : `@CurrentUserId()`. `userId` remplace `authorization` jusqu'aux appels vers identity et inventory.
- **identity, inventory, purchase** : `InternalGuard` global, avec `INTERNAL_TOKEN` exigé au démarrage.
- `CLAUDE.md`, `.env.example` et `compose.yaml` sont mis à jour.

### Vérifications effectuées

**Fichiers ouverts** (version de la branche, `git show origin/fix/centralize-authentification-call:<fichier>`) :
`api-gateway/src/{relay,identity,auth.controller,organization.controller,product.controller,main}.ts`,
`identity-service/src/{internal.guard,main}.ts`, `session/{session.guard,session.controller,session.service}.ts`,
`session/models/dtos/session.dto.ts`, `user/{user.controller,user.service}.ts`, les trois controllers de
`organization/`, `inventory-service/src/{current-user,identity.service,product.service,report.service,inventory.service}.ts`
et leurs controllers, `purchase-service/src/{current-user,identity.service,inventory.service,purchase.service,purchase.controller}.ts`,
tous les `compose.yaml`, `dev.compose.yaml`, `frontend/proxy.conf.mjs`, `frontend/src/app/auth.ts`, `CLAUDE.md`,
et les specs ajoutées ou modifiées.

**Tracé dans le code** :

- `fetchService` construit ses en-têtes à neuf et ne recopie aucun en-tête du navigateur : un client ne peut pas
  injecter `x-user-id` ni `x-internal-token` à travers la gateway.
- `x-session-id` vaut `session.id`, c'est-à-dire `hashToken(token)` : c'est bien la valeur qu'attendait
  `changePassword(userId, currentSessionId, …)` avant la PR.
- `/api/auth/me` renvoie `.user`, qui est toujours un `CurrentUserDto` : le contrat vu par le front ne change pas.
- Plus aucun appel à `/api/sessions/current` hors de la gateway, et `authorization` n'est plus lu que dans
  `SessionController.current`.
- Les `healthcheck` des compose ne visent que Postgres, MinIO et RabbitMQ : ils ne passent pas par `InternalGuard`.
- Le front n'appelle que la gateway (`proxy.conf.mjs`). media-service n'est pas relayé par la gateway et n'a donc
  pas besoin du guard.
- Swagger est monté hors des controllers Nest : `/api/docs` n'est pas bloqué par le guard global.
- La déconnexion et le changement de mot de passe prennent effet tout de suite : la session est revérifiée par
  `authenticate` à chaque requête.

**Contrôles mécaniques** (§5.1, adaptés à un diff back-end sans template ni traduction) :

- `console.*` ou code commenté ajouté : aucun.
- `export` ajouté sans lecteur hors de son fichier : aucun (`CurrentSession`, `FetchInit`, `CurrentSessionDto`,
  `CurrentSessionId`, `CurrentUser`, `CurrentUserId`, `InternalGuard`, `authenticate`, `requireStaff`,
  `CATALOG_MANAGE` sont tous lus ailleurs).
- Booléens de DTO, libellés en dur dans les templates, clés `fr.json` / `en.json` : sans objet (aucun DTO
  booléen, template ni traduction dans le diff).
- Code qui refait un mécanisme existant : `InternalGuard` est copié à l'identique dans trois services (voir 3.3).
- Commentaires et docs qui décrivent un comportement changé : `relay.ts`, `identity.ts`, les deux
  `identity.service.ts`, `purchase-service/src/inventory.service.ts` et `CLAUDE.md` sont à jour. Une formulation
  incomplète est relevée en 3.4.

**Questions fixes** (§5.2) : les abonnements, états d'écran, signaux et projections de champs sont sans objet, car
la PR ne touche pas le front. Appels en double et courses : pas de nouvel appel concurrent. Le nombre d'allers-retours
reste le même pour inventory et purchase, avec un appel HTTP en plus côté gateway pour les routes d'identity, en
échange d'une lecture de session en moins dans identity.

---

## 2. Points forts

- **Une seule vérification de la session** : un seul endroit à auditer, et la révocation (déconnexion,
  changement de mot de passe) agit sur toute la chaîne dès la requête suivante.
- **L'usurpation est fermée des deux côtés** : la gateway ne relaie aucun en-tête du client, et chaque service
  refuse un appel sans le secret, comparé en temps constant (`timingSafeEqual` sur les SHA-256, donc des
  longueurs égales).
- **Démarrage refusé sans `INTERNAL_TOKEN`**, dans les quatre projets : pas de guard qui comparerait
  silencieusement à `undefined`.
- **Les règles réservées à l'équipe sont mieux testées** : `requireStaff` est devenu une fonction pure, et les
  specs de `ProductService` et `ReportService` refusent maintenant un vrai utilisateur sans `CATALOG_MANAGE`, au
  lieu d'un _mock_ (doublure) qui rejetait sans condition.
- **Grosse suppression** : `requireSession` et `requireStaff` à distance disparaissent, et `ProductService` perd
  sa dépendance à `IdentityService`.
- Swagger décrit les nouveaux schémas (`internal`, `user`, `bearer`) : la doc reste utilisable à la main.

---

## 3. Problèmes & risques

### 3.1 [info] Un secret interne mal configuré se présente comme une session expirée

`identity-service/src/internal.guard.ts:24` (et les copies dans inventory et purchase)

**Ce qui se passe** : si la gateway et un service n'ont pas le même `INTERNAL_TOKEN` (variable oubliée ou
modifiée d'un seul côté au déploiement), le service répond 401. La gateway relaie ce 401, et l'intercepteur du
front (`frontend/src/app/auth.ts:76`) le prend pour une session expirée : il appelle `/api/auth/refresh`, change
les tokens, rejoue la requête, puis reçoit encore 401. L'utilisateur voit « Appel interne refusé ».

```
front ─▶ gateway ─▶ inventory : 401 « Appel interne refusé »
front : 401 ⇒ POST /api/auth/refresh (OK, nouveaux tokens) ⇒ rejoue ⇒ 401 ⇒ message d'erreur
```

**Ma recommandation** : rien à faire maintenant. Ça n'arrive qu'en cas d'erreur de configuration, et le message
renvoyé permet de trouver la cause. À garder en tête si un jour un 401 doit forcément vouloir dire « session ».

**Correctif** : petit si on le voulait (répondre 403 dans le guard), mais un 403 ne serait pas plus juste pour une
panne de configuration. **Limite acceptée.**

**Consignes pour l'agent qui corrigera** : rien à corriger.

### 3.2 [info] Le secret de dev est dans le dépôt, et les services sont joignables directement en dev

`*/compose.yaml` (`INTERNAL_TOKEN: lagonadeck-dev-internal-token`, `ports: ['3001:3001']` et suivants)

**Ce qui se passe** : en dev, identity, inventory et purchase publient leur port sur l'hôte, et le secret est
écrit dans les compose et les `.env.example`. Une machine du même réseau peut appeler
`localhost:3002` avec ce secret et n'importe quel `x-user-id`. Ce n'est pas un défaut en dev. Mais depuis cette
PR, la sécurité repose sur deux conditions : les services ne sont pas joignables depuis l'extérieur, et le secret
n'est pas celui du dépôt.

**Ma recommandation** : aucune configuration de prod n'est versionnée, donc rien à corriger dans cette PR. Le
jour où la prod sera écrite : un secret propre à l'environnement et des services sans `ports:` publiés, seule la
gateway étant exposée.

**Correctif** : sans objet ici. **Ticket** au moment du déploiement.

**Consignes pour l'agent qui corrigera** : rien à corriger dans cette PR.

### 3.3 [info] Le même `InternalGuard` est copié dans trois services

`identity-service/src/internal.guard.ts`, `inventory-service/src/internal.guard.ts`,
`purchase-service/src/internal.guard.ts` (et leurs specs, identiques octet pour octet)

**Ce qui se passe** : `CLAUDE.md` fixe « pas de lib partagée en dessous de 3 services qui partagent le même
contrat ». Ce contrat (`x-internal-token`, `x-user-id`) est désormais partagé par trois services : on atteint le
seuil.

**Ma recommandation** : rien à demander dans cette PR. Vingt-huit lignes copiées coûtent moins qu'une lib partagée
dans un dépôt sans monorepo. Simplement, la prochaine évolution du contrat (signature, rotation du secret) devra
être faite trois fois à l'identique, ou justifier la lib.

**Correctif** : sans objet. **Limite acceptée.**

**Consignes pour l'agent qui corrigera** : rien à corriger.

### 3.4 [nit] La règle du secret ne mentionne que la gateway

`CLAUDE.md:229`

**Ce qui se passe** : le nouveau point dit « tout appel entre la gateway et les services porte
`x-internal-token` ». Le code l'envoie aussi d'un service à l'autre (inventory → identity, purchase → identity,
purchase → inventory), et `InternalGuard` le dit dans son commentaire (« la gateway, un autre service »). Quelqu'un
qui ajoute un appel synchrone en lisant la puce précédente (« `fetch` avec `AbortSignal.timeout(5000)` ») peut
oublier l'en-tête. Il s'en rendrait compte au premier essai (401).

**Ma recommandation** : « tout appel synchrone (gateway → service ou service → service) porte
`x-internal-token` et, pour un utilisateur, `x-user-id` ».

**Correctif** : petit, une ligne de doc. **Corriger ici.**

**Consignes pour l'agent qui corrigera** : seul `CLAUDE.md` change. Passer Prettier sur le fichier.

---

## 4. Sécurité / correction

- **Usurpation** : fermée tant que le secret reste secret et que les services ne sont pas exposés (3.2). La gateway
  n'est pas une source d'en-têtes falsifiés : elle les construit elle-même.
- **Révocation** : immédiate, car la session est revérifiée à chaque requête par la gateway.
- **Contrat HTTP** : `/api/sessions/current` change de forme (`{ sessionId, user }`), mais son seul appelant est la
  gateway, qui est adaptée. `/api/auth/me` garde sa forme pour le front.
- **Données sensibles** : `sessionId` est le haché du token, et il ne sort pas de la gateway (`me` ne renvoie que
  `.user`).
- **Permissions** : inchangées, toujours vérifiées dans les services (`OrganizationAccessService`, `requireStaff`,
  `requirePermission` via identity).

---

## 5. Verdict

**Fusionnable.**

- **Bloquant** : aucun.
- **Recommandé (non bloquant)** : 3.4, une ligne de `CLAUDE.md`.

| #   | Gravité | Issue           | Résumé                                                                                     |
| --- | ------- | --------------- | ------------------------------------------------------------------------------------------ |
| 3.1 | info    | limite acceptée | Un secret interne différent entre deux services donne un 401 vu comme une session expirée. |
| 3.2 | info    | ticket          | La sécurité repose sur des services non exposés et un secret propre à la prod.             |
| 3.3 | info    | limite acceptée | `InternalGuard` copié dans trois services : le seuil de la lib partagée est atteint.       |
| 3.4 | nit     | corriger ici    | `CLAUDE.md` ne cite que les appels gateway → service pour le secret.                       |
