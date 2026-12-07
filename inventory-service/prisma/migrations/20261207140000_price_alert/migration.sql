-- CreateTable
CREATE TABLE "PriceAlert" (
    "organizationId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "alertedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceAlert_pkey" PRIMARY KEY ("organizationId","productId")
);

