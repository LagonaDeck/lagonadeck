# Architecture de la démo (production)

```mermaid
flowchart TB
  browser(["Navigateur"]) -->|"localhost:8000"| frontend

  subgraph gFront["frontend"]
    frontend["nginx"]
  end

  subgraph gGateway["api-gateway"]
    gateway1["api-gateway.1"]
    gateway2["api-gateway.2"]
  end

  frontend -->|"/api/"| gateway1
  frontend -->|"/api/"| gateway2

  subgraph gIdentity["identity-service"]
    identity1["identity-service.1"]
    identity2["identity-service.2"]
    identityReplica1[("identity-db-replica.1")]
    identityReplica2[("identity-db-replica.2")]
    identityDb[("identity-db-master")]
    identity1 --> identityReplica1
    identity2 --> identityReplica2
    identityReplica1 <-.- identityDb
    identityReplica2 <-.- identityDb
  end

  subgraph gInventory["inventory-service"]
    inventory1["inventory-service.1"]
    inventory2["inventory-service.2"]
    inventoryReplica1[("inventory-db-replica.1")]
    inventoryReplica2[("inventory-db-replica.2")]
    inventoryDb[("inventory-db-master")]
    inventory1 --> inventoryReplica1
    inventory2 --> inventoryReplica2
    inventoryReplica1 <-.- inventoryDb
    inventoryReplica2 <-.- inventoryDb
  end

  subgraph gPurchase["purchase-service"]
    purchase1["purchase-service.1"]
    purchase2["purchase-service.2"]
    purchaseReplica1[("purchase-db-replica.1")]
    purchaseReplica2[("purchase-db-replica.2")]
    purchaseDb[("purchase-db-master")]
    purchase1 --> purchaseReplica1
    purchase2 --> purchaseReplica2
    purchaseReplica1 <-.- purchaseDb
    purchaseReplica2 <-.- purchaseDb
  end

  subgraph gSales["sales-service"]
    sales1["sales-service.1"]
    sales2["sales-service.2"]
    salesReplica1[("sales-db-replica.1")]
    salesReplica2[("sales-db-replica.2")]
    salesDb[("sales-db-master")]
    sales1 --> salesReplica1
    sales2 --> salesReplica2
    salesReplica1 <-.- salesDb
    salesReplica2 <-.- salesDb
  end

  subgraph gNotification["notification-service"]
    notification1["notification-service.1"]
    notification2["notification-service.2"]
    notificationDb[("notification-db-master<br/>sans replica")]
    notification1 --> notificationDb
    notification2 --> notificationDb
  end

  gGateway --> gIdentity
  gGateway --> gInventory
  gGateway --> gPurchase
  gGateway --> gSales
  gGateway --> gNotification

  subgraph gRabbit["RabbitMQ"]
    queueNotification[["file notification-service"]]
    queueInventory[["file inventory-service"]]
    queueMail[["file mail-service"]]
  end

  subgraph gScheduler["scheduler"]
    scheduler["scheduler.1<br/>une seule instance"]
  end

  subgraph gMail["mail-service"]
    mail["mail-service.1"] --> mailpit["Mailpit<br/>localhost:8026"]
  end

  %% Liens invisibles : RabbitMQ sous les bases des services.
  identityDb ~~~ gRabbit
  inventoryDb ~~~ gRabbit
  purchaseDb ~~~ gRabbit
  salesDb ~~~ gRabbit
  notificationDb ~~~ gRabbit

  gIdentity -.->|"publie mail.send"| queueMail
  scheduler -.->|"publie catalog.sync, alerts.check"| queueInventory
  scheduler -.->|"publie report.monthly"| queueNotification
  gInventory <-.-|"consomme"| queueInventory
  gInventory -.->|"publie stock.dormant, price.rising"| queueNotification
  gNotification <-.-|"consomme"| queueNotification
  gNotification -.->|"publie mail.send"| queueMail
  queueMail -.->|"consomme"| mail
```
