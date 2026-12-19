-- CreateEnum
CREATE TYPE "RemakeReason" AS ENUM ('TOO_THIN_OR_PERFORATED', 'HIGH_OCCLUSION', 'MARGIN_OR_SEATING', 'CONTACTS', 'SHADE', 'FRACTURE', 'OTHER');

-- CreateEnum
CREATE TYPE "GuaranteeSuggestion" AS ENUM ('COVERED', 'CHARGE_PER_POLICY', 'TECHNICIAN_JUDGES', 'OUTSIDE_GUARANTEE');

-- CreateEnum
CREATE TYPE "RemakeOutcome" AS ENUM ('COVERED_BY_GUARANTEE', 'CHARGED_PER_POLICY', 'WAIVED_GOODWILL', 'NORMAL_REMAKE');

-- AlterTable
ALTER TABLE "Case" ADD COLUMN     "shippedAt" TIMESTAMPTZ(3),
ADD COLUMN     "synthetic" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "GuaranteePolicy" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "excludedChargeRatePct" INTEGER NOT NULL DEFAULT 50,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "GuaranteePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Remake" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "reason" "RemakeReason" NOT NULL,
    "requestedOn" DATE NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "loggedBy" TEXT NOT NULL,
    "loggedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "suggestion" "GuaranteeSuggestion" NOT NULL,
    "suggestedChargeRatePct" INTEGER,
    "suggestionBasis" JSONB NOT NULL,
    "shippedGuaranteeStatus" "GuaranteeStatus",
    "qcRunId" UUID,
    "dentistDecisionId" UUID,
    "outcome" "RemakeOutcome",
    "chargeRatePct" INTEGER,
    "override" BOOLEAN,
    "decisionNote" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Remake_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GuaranteePolicy_labId_key" ON "GuaranteePolicy"("labId");

-- CreateIndex
CREATE UNIQUE INDEX "Remake_caseId_key" ON "Remake"("caseId");

-- CreateIndex
CREATE INDEX "Remake_outcome_idx" ON "Remake"("outcome");

-- CreateIndex
CREATE INDEX "Case_status_shippedAt_idx" ON "Case"("status", "shippedAt");

-- AddForeignKey
ALTER TABLE "GuaranteePolicy" ADD CONSTRAINT "GuaranteePolicy_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Remake" ADD CONSTRAINT "Remake_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

