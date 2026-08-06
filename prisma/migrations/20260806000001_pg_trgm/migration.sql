-- Fuzzy company matching.
--
-- The matcher's fourth signal is trigram similarity against companyNormalized,
-- which catches "TechCorp" vs "Tech Corp" and ordinary typos that exact
-- matching misses. Prisma cannot express either the extension or a GIN operator
-- class in schema.prisma, so both live here.
--
-- Kept in its own migration (rather than appended to the init migration) so
-- regenerating the init SQL from the schema can never silently drop it.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Note the quoted camelCase column name: Prisma preserves field names verbatim
-- unless @map is used, so company_normalized would not resolve.
CREATE INDEX IF NOT EXISTS "Application_companyNormalized_trgm_idx"
  ON "Application" USING gin ("companyNormalized" gin_trgm_ops);
