import type { SurveyLikertResult } from './survey';

// Percentages in the distribution include every answer. Scores use only ratings.
export function getScaleStats(results: SurveyLikertResult[]) {
  let numericCount = 0;
  let sum = 0;
  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  for (const { value, count } of results) {
    if (typeof value !== 'number') continue;
    numericCount += count;
    sum += value * count;
    if (value >= 9) promoters += count;
    else if (value >= 7) passives += count;
    else detractors += count;
  }

  return {
    numericCount,
    average: numericCount ? Number((sum / numericCount).toFixed(1)) : null,
    score: numericCount ? Math.round(((promoters - detractors) / numericCount) * 100) : null,
    promoters,
    passives,
    detractors,
  };
}
