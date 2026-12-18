ALTER TABLE "Decision" ADD COLUMN     "draftRequestedAt" TIMESTAMPTZ(3);

-- A decision drafting now had its job asked for when it was created.
UPDATE "Decision" SET "draftRequestedAt" = "createdAt" WHERE "status" = 'DRAFTING';
