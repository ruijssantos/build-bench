import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { GuideUsage, PaintGuide } from "@/domain/paint-sessions";

/**
 * Schema — docs/PLAN.md §3.
 *
 * Nullability convention: a column is `.notNull()` only where the plan's
 * pseudo-schema either omits "NULL" on a foreign key, or the column is
 * structurally required (a primary key, or a foreign key that anchors the
 * row's identity — e.g. every kit_manual belongs to a kit). Descriptive
 * fields (notes, names, free text) are left nullable even where the plan
 * didn't mark them, since no insert logic exists yet to justify a stricter
 * constraint — tightening a column later is cheap, loosening a NOT NULL
 * that's already blocking real inserts is not.
 */

// ---------------------------------------------------------------------------
// 3.1 Reference data — seeded, read-mostly
// ---------------------------------------------------------------------------

export const ratioRule = pgTable("ratio_rule", {
  family: text("family").primaryKey(), // gloss | flat | semi | metallic | clear | lacquer |
  // sprayDecant | polycarb | enamel | primer | additive
  thinnerType: text("thinner_type"), // acrylic_retarder | lacquer_retarder | enamel_x20
  paintParts: real("paint_parts"),
  thinnerParts: real("thinner_parts"),
  windowLo: real("window_lo"),
  windowHi: real("window_hi"),
  psiText: text("psi_text"),
  coatsText: text("coats_text"),
  distanceText: text("distance_text"),
  notes: jsonb("notes").$type<string[]>(), // the "On the bench · 1:24" bullets
});

export const paint = pgTable("paint", {
  code: text("code").primaryKey(), // "XF-64", canonical, normalised
  line: text("line"), // X | XF | LP | TS | AS | PS | PRIMER
  name: text("name"),
  hex: text("hex"),
  family: text("family").references(() => ratioRule.family),
  finish: text("finish"), // gloss | flat | semi | metallic | clear
  sizeMl: integer("size_ml"),
  discontinued: boolean("discontinued").default(false),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
});

export const ratioOverride = pgTable("ratio_override", {
  id: serial("id").primaryKey(),
  paintCode: text("paint_code").references(() => paint.code), // override one paint...
  family: text("family").references(() => ratioRule.family), // ...or a whole family
  paintParts: real("paint_parts"),
  thinnerParts: real("thinner_parts"),
  psiText: text("psi_text"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

/*
 * `paint_brand` and `paint_equivalent` used to live here — the cross-brand
 * chart as tables, seeded from `seed/equivalents.json` and
 * `seed/paint-brands.json`. Both were dropped in migration 0007: nothing ever
 * read them. Every lookup in the app goes through `src/catalogue/
 * equivalents.ts`, which imports those same JSON files at module scope, per
 * the reference-data rule (§3.1, PERFORMANCE.md §2) — a chart that only
 * changes on deploy is read from the committed file, not queried.
 *
 * They survived the Phase 6 sweep on the argument that Phase 7's research
 * might write `claude-research` rows into them. Phase 7 shipped and doesn't.
 * The JSON files stay; only the tables went.
 */

// ---------------------------------------------------------------------------
// 3.2 Your data — read/write
// ---------------------------------------------------------------------------

export const inventoryItem = pgTable("inventory_item", {
  id: serial("id").primaryKey(),
  paintCode: text("paint_code")
    .notNull()
    .references(() => paint.code),
  form: text("form"), // bottle | spray_can | decanted_jar
  state: text("state"), // low (null reads as "in stock")
  quantity: integer("quantity"),
  purchasedFrom: text("purchased_from"), // a shop name, free text — §8, no pricing
  purchasedAt: date("purchased_at"),
  notes: text("notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

/**
 * One table for the wishlist and the stash both — §6, Phases 3 and 4. A kit
 * you want and a kit you own are the same object with the same fields; buying
 * one is a `status` change, not a copy into a second table, which is what
 * keeps the research you did before buying attached to it afterwards.
 */
export const kit = pgTable(
  "kit",
  {
    id: serial("id").primaryKey(),
    brand: text("brand"),
    kitNumber: text("kit_number"),
    name: text("name"),
    scale: text("scale"), // "1:24"
    category: text("category"), // cars | motorcycles | aircraft | armour | ships | figures | other
    status: text("status").notNull().default("wishlist"), // wishlist | stash | building | built
    scalematesUrl: text("scalemates_url"), // the reference page, §2.4
    imageUrl: text("image_url"), // Vercel Blob — sourced once, never hotlinked
    purchasedFrom: text("purchased_from"), // a shop name, free text
    purchasedAt: date("purchased_at"),
    startedAt: date("started_at"), // stamped on stash → building, editable after
    completedAt: date("completed_at"), // stamped on building → built, editable after
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("kit_status_idx").on(table.status)],
);

/**
 * The wishlist's "Other Items" section — tools, consumables, anything that
 * isn't a kit. Deliberately not a `kit` row with empty columns: it has no
 * brand, no scale and no Scalemates page, and it never graduates into a stash.
 */
export const wishlistItem = pgTable("wishlist_item", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  url: text("url"),
  notes: text("notes"),
  status: text("status").notNull().default("wanted"), // wanted | bought
  addedAt: timestamp("added_at", { withTimezone: true }).defaultNow(),
});

export const kitManual = pgTable("kit_manual", {
  // YOU upload these — §4.3, never auto-downloaded
  id: serial("id").primaryKey(),
  kitId: integer("kit_id")
    .notNull()
    .references(() => kit.id),
  blobUrl: text("blob_url").notNull(), // Vercel Blob
  filename: text("filename"),
  label: text("label"), // legacy: no longer written or shown (docs/PLAN.md §6 Phase 4a)
  sizeBytes: integer("size_bytes"),
  pageCount: integer("page_count"), // written by extraction, which counts to trim
  paintsExtractedAt: timestamp("paints_extracted_at", { withTimezone: true }),
  /** Did the pages extraction read contain the kit's paint chart? Null until
   * extracted; false is what offers a full-manual re-read (§4.3). */
  paintChartFound: boolean("paint_chart_found"),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).defaultNow(),
});

/**
 * One manual's paint sessions — `domain/paint-sessions.ts`, docs/PLAN.md §5.5.
 * One row per manual, holding the last good guide *and* the latest run's
 * state, so a rebuild that fails doesn't cost the guide it was replacing.
 */
export const kitPaintGuide = pgTable(
  "kit_paint_guide",
  {
    id: serial("id").primaryKey(),
    kitId: integer("kit_id")
      .notNull()
      .references(() => kit.id),
    manualId: integer("manual_id")
      .notNull()
      .references(() => kitManual.id),
    status: text("status").notNull(), // running | done | failed
    error: text("error"),
    guide: jsonb("guide").$type<PaintGuide>(),
    usage: jsonb("usage").$type<GuideUsage>(), // what the run behind `guide` was billed for
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    builtAt: timestamp("built_at", { withTimezone: true }),
  },
  // Unique: starting a run is an upsert on this, which is what stops two at once.
  (table) => [
    uniqueIndex("kit_paint_guide_manual_idx").on(table.manualId),
    index("kit_paint_guide_kit_idx").on(table.kitId),
  ],
);

/**
 * `research_job` and `kit_research` are retired: they held the Upgrades
 * search, which paint sessions replaced. Nothing writes or reads them; they
 * stay because dropping them deletes results that were paid for, which is the
 * owner's call. `deleteKit` still clears a kit's rows — both reference `kit`.
 */
export const researchJob = pgTable(
  "research_job",
  {
    // drives the staged pipeline — §5.1
    id: uuid("id").primaryKey().defaultRandom(),
    kitId: integer("kit_id").references(() => kit.id), // nullable: research before buying
    query: text("query"),
    stage: text("stage"), // investigate | extract (running) | done | failed
    stageStatus: jsonb("stage_status").$type<
      Record<string, { ok: boolean; error?: string; durationMs?: number; tokens?: number }>
    >(),
    partial: jsonb("partial").$type<Record<string, unknown>>(), // accumulated result between stages
    error: text("error"),
    /** Every call this job made, summed as it goes — including the ones that
     * failed, which `kit_research.usage` never sees. The cost of a run that
     * produced nothing is still a cost (§7). */
    usage: jsonb("usage").$type<Record<string, number>>(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("research_job_kit_idx").on(table.kitId)],
);

export const kitResearch = pgTable(
  "kit_research",
  {
    // the finished, cached result
    id: serial("id").primaryKey(),
    kitId: integer("kit_id").references(() => kit.id),
    jobId: uuid("job_id")
      .notNull()
      .references(() => researchJob.id),
    /** The parts made for this kit.
     * The table keeps its name from when it held difficulty, fit issues and
     * tips (dropped in 0009); renaming it buys nothing but a riskier migration. */
    upgrades: jsonb("upgrades").$type<
      Array<{ maker: string | null; name: string; code: string | null; kind: string; adds: string | null; sourceUrls: string[] }>
    >(),
    sources: jsonb("sources").$type<string[]>(),
    modelUsed: text("model_used"),
    /** What the run that produced this cost — `RunUsage`, both stages and any
     * retries summed. Raw counts, not dollars, so a price change re-prices
     * history rather than leaving it frozen at an old rate. */
    usage: jsonb("usage").$type<Record<string, number>>(),
    researchedAt: timestamp("researched_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("kit_research_kit_idx").on(table.kitId)],
);

export const kitPaintRequirement = pgTable("kit_paint_requirement", {
  // the manual's paint callouts
  id: serial("id").primaryKey(),
  kitId: integer("kit_id")
    .notNull()
    .references(() => kit.id),
  manualId: integer("manual_id").references(() => kitManual.id),
  rawLabel: text("raw_label"), // exactly as printed: "X-11 CHROME SILVER"
  paintCode: text("paint_code").references(() => paint.code), // resolved; null if unresolvable
  source: text("source"), // manual_pdf | research | manual_entry
  /**
   * Set when the owner dismisses an unresolved callout — extraction misreads
   * a table cell, or names something that isn't a paint, and there is no
   * point being told about it forever.
   *
   * Deliberately a column on this table rather than a list somewhere else,
   * because that is what makes "re-extracting resets it" true for free:
   * `replaceManualPaintRequirements` writes fresh rows and drops the old
   * ones, so a re-run cannot inherit a dismissal. Nothing has to remember to
   * clear anything.
   */
  dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
});

export const buildLogEntry = pgTable("build_log_entry", {
  id: serial("id").primaryKey(),
  kitId: integer("kit_id")
    .notNull()
    .references(() => kit.id),
  stage: text("stage"), // research | prep | primer | body_colour | clear | polish |
  // interior | engine | chassis | decals | final
  title: text("title"),
  bodyMd: text("body_md"),
  occurredOn: date("occurred_on"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const buildPhoto = pgTable("build_photo", {
  id: serial("id").primaryKey(),
  entryId: integer("entry_id")
    .notNull()
    .references(() => buildLogEntry.id),
  blobUrl: text("blob_url").notNull(),
  caption: text("caption"),
  sort: integer("sort"),
});
