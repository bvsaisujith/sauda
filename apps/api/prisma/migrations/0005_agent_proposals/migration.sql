-- Proposals gain an owner, a version, a real committing state and an error
-- message so a commit can be claimed atomically and retried safely.
ALTER TYPE "ProposalStatus" RENAME TO "ProposalStatus_old";
CREATE TYPE "ProposalStatus" AS ENUM ('PENDING', 'COMMITTING', 'COMMITTED', 'FAILED', 'EXPIRED', 'CANCELLED');
ALTER TABLE "Proposal" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Proposal" ALTER COLUMN "status" TYPE "ProposalStatus" USING ("status"::text::"ProposalStatus");
ALTER TABLE "Proposal" ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE "ProposalStatus_old";

ALTER TABLE "Proposal" ADD COLUMN "ownerId" TEXT;
ALTER TABLE "Proposal" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Proposal" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Proposal" ADD COLUMN "error" TEXT;

CREATE INDEX "Proposal_shopId_createdAt_idx" ON "Proposal"("shopId", "createdAt");