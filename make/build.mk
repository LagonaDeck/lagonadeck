##@ Build et tests

build: ## Build les 8 projets
	@for p in $(PROJECTS); do echo "========= $$p ========="; (cd $$p && npm run build) || exit 1; done

test: ## Lance les tests du frontend, d'identity-service, inventory-service, purchase-service, sales-service, notification-service et mail-service
	@for p in frontend identity-service inventory-service purchase-service sales-service notification-service; do echo "========= $$p ========="; (cd $$p && npm test) || exit 1; done
	@$(call mail_service,uv run pytest)

.PHONY: build test
