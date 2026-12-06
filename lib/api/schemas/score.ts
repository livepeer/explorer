import { z } from "zod";

const MetricSchema = z.object({
  success_rate: z.number(),
  round_trip_score: z.number(),
  score: z.number(),
});

/**
 * One orchestrator's metrics by region. Invalid regions are dropped rather
 * than failing the whole response, so one malformed region does not hide
 * every orchestrator's metrics.
 */
const RegionalMetricsSchema = z
  .record(z.string(), z.unknown())
  .transform((regions) =>
    Object.fromEntries(
      Object.entries(regions).flatMap(([region, metric]) => {
        const result = MetricSchema.safeParse(metric);
        if (!result.success) {
          console.warn(
            "[api/score] Dropping invalid metrics region:",
            region,
            metric,
            result.error.issues.map((e) => e.message).join(", ")
          );
          return [];
        }
        return [[region, result.data] as const];
      })
    )
  );

/**
 * Metrics server response: orchestrator address -> region -> metric.
 */
export const MetricsResponseSchema = z.record(
  z.string(),
  RegionalMetricsSchema.optional()
);

export const ScoreResponseSchema = z.object({
  value: z.number(),
  region: z.string(),
  model: z.string(),
  pipeline: z.string(),
  orchestrator: z.string(),
});

/**
 * Only the fields the score routes read are validated, so an unexpected value
 * in any other field does not drop the row.
 */
const PriceRowSchema = z.object({
  Address: z.string(),
  PricePerPixel: z.number(),
});

/**
 * Pricing server response. Invalid rows are dropped rather than failing the
 * whole response, so one malformed orchestrator does not hide every price.
 */
export const PriceResponseSchema = z.array(z.unknown()).transform((rows) =>
  rows.flatMap((row) => {
    const result = PriceRowSchema.safeParse(row);
    if (!result.success) {
      console.warn(
        "[api/score] Dropping invalid pricing row:",
        row,
        result.error.issues.map((e) => e.message).join(", ")
      );
      return [];
    }
    return [result.data];
  })
);

export const PipelineQuerySchema = z.object({
  pipeline: z.string().optional(),
  model: z.string().optional(),
});
