##@ Docker

docker-dev-up: ## Démarre les conteneurs de développement
	@docker compose -f dev.compose.yaml up -d

docker-dev-up-rebuild: ## Démarre les conteneurs de développement en reconstruisant les images
	@docker compose -f dev.compose.yaml up -d --renew-anon-volumes

docker-dev-down: ## Arrête les conteneurs de développement
	@docker compose -f dev.compose.yaml down

docker-dev-restart: ## Redémarre les conteneurs de développement
	@docker compose -f dev.compose.yaml restart

docker-dev-clean: ## Arrête les conteneurs et efface toutes les données (bases et MinIO)
	@docker compose -f dev.compose.yaml down --volumes

# Un tag par déploiement : avec la même image, `docker stack deploy` ne relance rien.
SWARM_TAG := $(shell date +%Y%m%d%H%M%S)

docker-swarm-deploy: ## Construit les images et déploie ou met à jour le stack Swarm (localhost:8000, Mailpit :8026)
	@[ "$$(docker info --format '{{.Swarm.LocalNodeState}}')" = active ] || docker swarm init
	@TAG=$(SWARM_TAG) docker compose -p lagonadeck-swarm -f swarm.compose.yaml build
	@TAG=$(SWARM_TAG) docker stack deploy -c swarm.compose.yaml lagonadeck-swarm

docker-swarm-status: ## Liste les services du stack Swarm et leurs replicas
	@docker stack services lagonadeck-swarm

# Une charge assez longue pour que l'autoscaler la voie.
LB_REQUESTS ?= 60000
LB_CONCURRENCY ?= 100

docker-swarm-lb: ## Charge l'API (LB_REQUESTS=60000, LB_CONCURRENCY=100) : requêtes par task, replicas et autoscaler en direct
	@sh make/swarm-lb.sh $(LB_REQUESTS) $(LB_CONCURRENCY)

docker-swarm-down: ## Supprime le stack Swarm (les données des bases sont gardées)
	@docker stack rm lagonadeck-swarm

.PHONY: docker-dev-up docker-dev-up-rebuild docker-dev-down docker-dev-restart docker-dev-clean docker-swarm-deploy docker-swarm-status docker-swarm-lb docker-swarm-down
