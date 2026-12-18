-- CreateEnum
CREATE TYPE "Material" AS ENUM ('ZIRCONIA', 'LITHIUM_DISILICATE', 'PFM', 'FULL_METAL', 'OTHER');

-- CreateEnum
CREATE TYPE "FieldSource" AS ENUM ('STRUCTURED', 'LLM', 'TECHNICIAN');

-- CreateEnum
CREATE TYPE "GuaranteeStatus" AS ENUM ('NOT_APPLICABLE', 'ELIGIBLE', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "ApprovalMode" AS ENUM ('AUTO_POLICY', 'TECHNICIAN');

-- CreateEnum
CREATE TYPE "DecisionStatus" AS ENUM ('DRAFTING', 'DRAFT_READY', 'SENT', 'DECIDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "DecisionChoice" AS ENUM ('RESCAN', 'PROCEED', 'CALL_ME');

-- CreateEnum
CREATE TYPE "DecidedBy" AS ENUM ('DENTIST', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "RxExtractionStatus" AS ENUM ('DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "IntakeKind" AS ENUM ('NEW', 'RESCAN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "QcFindingType" ADD VALUE 'RX_MISSING';
ALTER TYPE "QcFindingType" ADD VALUE 'RX_CONFLICT';
ALTER TYPE "QcFindingType" ADD VALUE 'RX_LOW_CONFIDENCE';

-- AlterEnum
ALTER TYPE "Severity" ADD VALUE 'LOW';

-- AlterTable
ALTER TABLE "Case" ADD COLUMN     "decidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "doctorId" UUID NOT NULL,
ADD COLUMN     "guaranteeExcludedFindingId" UUID,
ADD COLUMN     "guaranteeStatus" "GuaranteeStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
ADD COLUMN     "ingestedAt" TIMESTAMPTZ(3) NOT NULL,
ADD COLUMN     "labId" UUID NOT NULL,
ADD COLUMN     "material" "Material",
ADD COLUMN     "materialSource" "FieldSource",
ADD COLUMN     "notifiedAt" TIMESTAMPTZ(3),
ADD COLUMN     "qcDoneAt" TIMESTAMPTZ(3),
ADD COLUMN     "rxNotes" TEXT NOT NULL,
ADD COLUMN     "rxStructured" JSONB NOT NULL,
ADD COLUMN     "scanSubmittedAt" TIMESTAMPTZ(3) NOT NULL;

-- AlterTable
ALTER TABLE "QcFinding" ADD COLUMN     "detail" JSONB,
ADD COLUMN     "qcRunId" UUID NOT NULL,
ALTER COLUMN "measuredMm" DROP NOT NULL,
ALTER COLUMN "thresholdMm" DROP NOT NULL,
ALTER COLUMN "location" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Lab" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Lab_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabThreshold" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "material" "Material" NOT NULL,
    "minOcclusalMm" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "LabThreshold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Doctor" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "displayName" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "prefersCall" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Doctor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutoSendPolicy" (
    "id" UUID NOT NULL,
    "labId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "findingType" "QcFindingType" NOT NULL,
    "material" "Material" NOT NULL,
    "maxSeverity" "Severity" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "approvedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AutoSendPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeSubmission" (
    "id" UUID NOT NULL,
    "kind" "IntakeKind" NOT NULL,
    "caseId" UUID,
    "rawPayload" JSONB NOT NULL,
    "scanSubmittedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "IntakeSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QcRun" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "prepFileId" UUID NOT NULL,
    "opposingFileId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clearanceDoneAt" TIMESTAMPTZ(3),
    "minClearanceMm" DOUBLE PRECISION,
    "minPoint" JSONB,
    "inputHash" TEXT,
    "heatmapFileId" UUID,
    "warnings" JSONB,
    "engineElapsedMs" INTEGER,

    CONSTRAINT "QcRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RxExtraction" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "status" "RxExtractionStatus" NOT NULL,
    "mode" TEXT NOT NULL,
    "model" TEXT,
    "response" JSONB NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RxExtraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decision" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "qcRunId" UUID NOT NULL,
    "status" "DecisionStatus" NOT NULL,
    "approvalMode" "ApprovalMode" NOT NULL,
    "findingIds" TEXT[],
    "policyId" UUID,
    "templateId" TEXT,
    "templateVersion" INTEGER,
    "language" TEXT NOT NULL,
    "aiDraft" JSONB,
    "draftError" TEXT,
    "finalMessage" JSONB,
    "reviewedBy" TEXT,
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMPTZ(3),
    "tokenConsumedAt" TIMESTAMPTZ(3),
    "choice" "DecisionChoice",
    "decidedBy" "DecidedBy",
    "decidedAt" TIMESTAMPTZ(3),
    "hash" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LabThreshold_labId_material_key" ON "LabThreshold"("labId", "material");

-- CreateIndex
CREATE UNIQUE INDEX "AutoSendPolicy_labId_number_key" ON "AutoSendPolicy"("labId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "QcRun_caseId_attempt_key" ON "QcRun"("caseId", "attempt");

-- CreateIndex
CREATE UNIQUE INDEX "RxExtraction_caseId_key" ON "RxExtraction"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "Decision_tokenHash_key" ON "Decision"("tokenHash");

-- CreateIndex
CREATE INDEX "Decision_caseId_idx" ON "Decision"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "CaseFile_caseId_storageKey_key" ON "CaseFile"("caseId", "storageKey");

-- CreateIndex
CREATE INDEX "QcFinding_qcRunId_idx" ON "QcFinding"("qcRunId");

-- AddForeignKey
ALTER TABLE "LabThreshold" ADD CONSTRAINT "LabThreshold_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutoSendPolicy" ADD CONSTRAINT "AutoSendPolicy_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Case" ADD CONSTRAINT "Case_labId_fkey" FOREIGN KEY ("labId") REFERENCES "Lab"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Case" ADD CONSTRAINT "Case_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QcRun" ADD CONSTRAINT "QcRun_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QcFinding" ADD CONSTRAINT "QcFinding_qcRunId_fkey" FOREIGN KEY ("qcRunId") REFERENCES "QcRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RxExtraction" ADD CONSTRAINT "RxExtraction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_qcRunId_fkey" FOREIGN KEY ("qcRunId") REFERENCES "QcRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

