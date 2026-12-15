-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('RECEIVED', 'QC_RUNNING', 'RX_REVIEW', 'QC_PASSED', 'QC_FLAGGED', 'PENDING_REVIEW', 'AWAITING_DECISION', 'ON_HOLD', 'FOLLOW_UP', 'READY_FOR_DESIGN', 'SHIPPED', 'REMAKE_REVIEW', 'REMAKE_IN_PROGRESS');

-- CreateEnum
CREATE TYPE "CaseFileKind" AS ENUM ('PREP_ARCH', 'OPPOSING_ARCH', 'HEATMAP');

-- CreateEnum
CREATE TYPE "QcFindingType" AS ENUM ('CLEARANCE');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "Case" (
    "id" UUID NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'RECEIVED',
    "toothFdi" INTEGER NOT NULL,
    "roi" JSONB NOT NULL,
    "thresholdMm" DOUBLE PRECISION,
    "qcError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseFile" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "kind" "CaseFileKind" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaseFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QcFinding" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "type" "QcFindingType" NOT NULL,
    "measuredMm" DOUBLE PRECISION NOT NULL,
    "thresholdMm" DOUBLE PRECISION NOT NULL,
    "location" JSONB NOT NULL,
    "severity" "Severity" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QcFinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseEvent" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "fromStatus" "CaseStatus",
    "toStatus" "CaseStatus" NOT NULL,
    "actor" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CaseFile_caseId_idx" ON "CaseFile"("caseId");

-- CreateIndex
CREATE INDEX "QcFinding_caseId_idx" ON "QcFinding"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "CaseEvent_caseId_seq_key" ON "CaseEvent"("caseId", "seq");

-- AddForeignKey
ALTER TABLE "CaseFile" ADD CONSTRAINT "CaseFile_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QcFinding" ADD CONSTRAINT "QcFinding_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseEvent" ADD CONSTRAINT "CaseEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
