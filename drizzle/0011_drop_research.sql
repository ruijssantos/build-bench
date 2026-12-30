-- Replay-safe per the rule in scripts/migrate.mts.

-- The Upgrades search is gone and the owner asked for its results to go with
-- it. kit_research first: its job_id references research_job. No CASCADE, so
-- anything unexpected still pointing at these stops the migration.
DROP TABLE IF EXISTS "kit_research";--> statement-breakpoint
DROP TABLE IF EXISTS "research_job";
