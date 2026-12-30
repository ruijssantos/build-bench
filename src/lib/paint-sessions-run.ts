import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import { findKitManualById } from "@/db/repositories/kit-manuals";
import { failPaintGuide, savePaintGuide } from "@/db/repositories/kit-paint-guides";
import {
  formatGuideCost,
  normalizePaintSessions,
  PaintSessionsSchema,
  type GuideUsage,
  type PaintGuide,
} from "@/domain/paint-sessions";
import { describeAnthropicError, logAnthropicError } from "@/lib/anthropic-errors";
import { loadManualPdf } from "@/lib/manual-pdf";
import type { Result } from "@/lib/result";

/**
 * Reads a whole manual and writes its paint sessions — docs/PLAN.md §5.5.
 *
 * A second call beside `/api/kits/extract`, not more fields on it. That one
 * reads five pages, because the paint chart is all it needs; this needs every
 * assembly step, since that's where the manual says which part takes which
 * colour. Apart, the paint list still answers in seconds and neither failure
 * takes the other with it.
 *
 * Runs in `after()`, with nobody waiting on the response: a whole manual
 * takes minutes, longer than a phone stays awake. So the outcome — the guide,
 * or the reason there isn't one — always lands on the manual's
 * `kit_paint_guide` row, which the kit page polls.
 */

/** Priced in `domain/paint-sessions.ts` — change the two together. */
const MODEL = "claude-opus-5";

/** Gives up while there's still time to record why: the invocation itself is
 * killed at 300s (`maxDuration` on the bench layout), which records nothing. */
const RUN_TIMEOUT_MS = 270_000;

const SYSTEM_PROMPT = `You turn a scale-model kit's instruction manual into a painting guide grouped by paint, for a hobbyist who paints one colour at a time: load the airbrush once, paint every part that takes that colour, clean up, move to the next.

Read the attached manual. Work through every assembly step and the painting and marking pages, and note each paint callout: the part it points at, the step it appears in, and how much of the part it covers. Then regroup those callouts by paint.

sessions — one per paint:
- paint: the paint as printed, code and name, e.g. "X-11 Chrome Silver". Manuals usually print only the code next to a part; take the name from the paint chart.
- codeGuess: just the code. When the manual's chart gives a Tamiya equivalent for another brand's code, use the Tamiya code. null if no code is printed. Never invent one.
- note: one sentence only when something applies to the whole session, such as an order between two sprays that must be masked. Usually null.
- rows: one per part, or per group of parts painted alike in the same step.
  - part: part numbers exactly as printed, then what the part is in brackets when the manual or drawing makes that clear: "C10, C11 (rear wishbones)". For a small area, name it: "Rim of A12", "Springs on C10, C11".
  - step: the assembly step number it's painted in. Use a range or list when it spans several.
  - coverage: "full" — the whole part, no other colour on it. "base" — the whole part, then other colours go on top. "inside" — only the inner faces of a body or cowling. "detail" — only a small area, brushed or masked.
  - area: which face or area, when a full or base coat covers only part of it, such as "outer face". Otherwise null.
  - thenBrush: what else that same part needs, short: "Rim XF-1", "Centres X-11", "Rest of B11 is X-18". Include an order that matters, such as gluing or masking first. null when there's nothing.

A part with several colours appears in several sessions — as "base" under its main colour, with the others in thenBrush, and as "detail" under each of the others.

Order the sessions the way they should be painted: mechanical, chassis and interior colours first, the body colour last.

mixes — callouts that combine paints, e.g. "XF-18 + X-22 (1:1)", with the ratio as printed. A part painted with a mix goes here, not under either component's session. If the manual names mixes ("Paint A"), give the formula, not the name.

bareMetal — metal, photo-etched or plated parts the manual leaves unpainted. Empty if the manual doesn't show any.

When the manual offers several marking versions with different colours, include each and say which version in part or thenBrush.

Report only what the manual shows. These drawings are dense and the callouts small, so read them carefully: a wrong colour gets painted onto a real part. If you can't tell which part a callout points at, leave that row out. If the document has no painting instructions — a decal sheet, say — return empty arrays; that is a normal result.`;

/** Runs one claimed build to the end. Never throws: every failure is recorded
 * on the row with a reason the kit page shows (§7 rule 1). */
export async function runPaintSessions(manualId: number, kitId: number): Promise<void> {
  const startedAt = Date.now();
  try {
    const result = await readSessions(manualId, kitId);
    if (!result.ok) {
      await failPaintGuide(manualId, result.error);
      return;
    }

    const saved = await savePaintGuide(manualId, result.guide, result.usage);
    // §7 rule 2: say what changed. This line is also the cost measurement.
    console.info(
      `[paint-sessions] kit ${kitId} manual ${manualId}: ${saved ? "saved" : "NOT saved, manual removed mid-run —"} ` +
        `${result.guide.sessions.length} sessions, ${result.guide.mixes.length} mixes, ` +
        `${result.usage.inputTokens} in / ${result.usage.outputTokens} out, ~${formatGuideCost(result.usage)}, ` +
        `${Math.round((Date.now() - startedAt) / 1000)}s`,
    );
  } catch (error) {
    // Only a storage or database failure gets here. Best effort: if the row
    // can't be written either, the stall rule ends the spinner.
    console.error(`[paint-sessions] manual ${manualId} failed outside the API call:`, error);
    await failPaintGuide(manualId, "The paint sessions couldn't be saved — try again.").catch(() => {});
  }
}

async function readSessions(
  manualId: number,
  kitId: number,
): Promise<Result<{ guide: PaintGuide; usage: GuideUsage }>> {
  const signal = AbortSignal.timeout(RUN_TIMEOUT_MS);

  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, error: "Paint sessions aren't set up yet — ANTHROPIC_API_KEY is missing." };
  }
  const manual = await findKitManualById(manualId, kitId);
  if (!manual) return { ok: false, error: "That manual is no longer on this kit." };

  const loaded = await loadManualPdf(manual, Number.MAX_SAFE_INTEGER);
  if (!loaded.ok) return loaded;

  const client = new Anthropic();
  let uploadedFileId: string | null = null;
  try {
    const uploaded = await client.files.upload(
      { file: await toFile(loaded.pdf.bytes, manual.filename ?? "manual.pdf", { type: "application/pdf" }) },
      { signal },
    );
    uploadedFileId = uploaded.id;

    const response = await client.messages
      .stream(
        {
          model: MODEL,
          max_tokens: 32000,
          thinking: { type: "adaptive" },
          // `medium`, where the paint list uses `high`: this reads several
          // times the pages inside the same 300s ceiling.
          output_config: { effort: "medium", format: zodOutputFormat(PaintSessionsSchema) },
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                { type: "document", source: { type: "file", file_id: uploadedFileId } },
                { type: "text", text: `Create the painting guide for this ${loaded.pdf.totalPages}-page manual.` },
              ],
            },
          ],
        },
        { signal },
      )
      .finalMessage();

    if (response.stop_reason === "refusal") {
      return { ok: false, error: "The paint sessions couldn't be completed — try again." };
    }
    if (response.stop_reason === "max_tokens") {
      return { ok: false, error: "This manual's paint sessions ran longer than could fit — try again." };
    }
    if (!response.parsed_output) {
      return { ok: false, error: "The paint sessions came back unreadable — try again." };
    }

    return {
      ok: true,
      guide: normalizePaintSessions(response.parsed_output),
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
    };
  } catch (error) {
    if (signal.aborted) {
      console.error(`[paint-sessions] manual ${manualId} gave up after ${RUN_TIMEOUT_MS / 1000}s`);
      return { ok: false, error: "Reading this manual took too long and was stopped — try again." };
    }
    logAnthropicError("paint-sessions", error);
    return { ok: false, error: describeAnthropicError(error, "Creating the paint sessions") };
  } finally {
    if (uploadedFileId) {
      await client.files.delete(uploadedFileId).catch((error: unknown) => {
        console.error(`[paint-sessions] failed to delete uploaded file ${uploadedFileId}:`, error);
      });
    }
  }
}
