-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "emailVerificationTokenHash" TEXT,
ADD COLUMN     "emailVerificationTokenExpiresAt" TIMESTAMP(3);

-- Contas que já existiam antes da verificação de e-mail não são afetadas:
-- contam como verificadas desde a criação (não aparece aviso pra elas e um
-- login Google/Apple continua vinculando sem mexer na senha).
UPDATE "User" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL;

-- CreateIndex
CREATE INDEX "User_emailVerificationTokenHash_idx" ON "User"("emailVerificationTokenHash");
