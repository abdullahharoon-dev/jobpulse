-- Second company form for matching.
--
-- One normalised column cannot unify both of these pairs:
--   "Globex Corporation" ≈ "Globex"    (legal suffix must be STRIPPED)
--   "Tech Corp"          ≈ "TechCorp"  (legal suffix must be KEPT — stripping
--                                       turns the first into "tech")
--
-- companyCompact is the suffix-preserving, whitespace-free form, so the fused
-- and spaced spellings of a name collapse to the same string. The matcher
-- compares both columns and treats a hit on either as a match.

ALTER TABLE "Application" ADD COLUMN "companyCompact" TEXT NOT NULL DEFAULT '';

-- Backfill: lowercase and strip every non-alphanumeric character. This mirrors
-- normalizeCompanyCompact() in lib/normalize.ts for ASCII input; rows with
-- accented names are corrected on their next write, and the seed regenerates
-- them exactly.
UPDATE "Application"
SET "companyCompact" = regexp_replace(lower(company), '[^a-z0-9]+', '', 'g');

ALTER TABLE "Application" ALTER COLUMN "companyCompact" DROP DEFAULT;

CREATE INDEX "Application_userId_companyCompact_idx"
  ON "Application"("userId", "companyCompact");

CREATE INDEX "Application_companyCompact_trgm_idx"
  ON "Application" USING gin ("companyCompact" gin_trgm_ops);
