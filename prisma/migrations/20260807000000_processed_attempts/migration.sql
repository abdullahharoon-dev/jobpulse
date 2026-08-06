-- Attempt counter on the idempotency ledger.
--
-- Transient classification failures (a rate limit, a network blip) must be
-- retried, but incremental enumeration only returns what is NEW since the Gmail
-- cursor — so a failed message sits behind the cursor and is never seen again.
-- The sync therefore folds failed messages back in explicitly.
--
-- That reintroduces the opposite risk: a message that fails for a permanent
-- reason would be retried every twenty minutes forever. This counter bounds it.

ALTER TABLE "ProcessedMessage" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;

-- Find retryable work without scanning the whole ledger.
CREATE INDEX "ProcessedMessage_userId_outcome_attempts_idx"
  ON "ProcessedMessage"("userId", "outcome", "attempts");
