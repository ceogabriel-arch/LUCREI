-- CreateTable
CREATE TABLE "OAuthStateUse" (
    "jti" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthStateUse_pkey" PRIMARY KEY ("jti")
);

-- CreateTable
CREATE TABLE "PendingShopConnection" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "marketplace" "Marketplace" NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingShopConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OAuthStateUse_expiresAt_idx" ON "OAuthStateUse"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "PendingShopConnection_codeHash_key" ON "PendingShopConnection"("codeHash");

-- CreateIndex
CREATE INDEX "PendingShopConnection_expiresAt_idx" ON "PendingShopConnection"("expiresAt");
