/**
 * Every default the per-dentist page uses, in one place.
 *
 * Why the assumed remake rate after "Proceed as is" is 7%: about 2.5% of
 * crowns come back as remakes; about 10% of those remakes come from low
 * occlusal clearance; the clearance check catches about 80% of those cases;
 * and about 3% of units are clearance-flagged. So among flagged units where
 * the dentist proceeds anyway, the share that comes back for clearance is
 *
 *   2.5% × 10% × 80% ÷ 3% ≈ 6.7%, rounded to 7%.
 *
 * The page uses this rate only when the lab's own history has too few
 * proceeded-after-flag cases (`minProceededForRate`), and labels it "assumed".
 * The synthetic history uses the same number (`PROCEEDED_REMAKE_RATE`).
 */
export const DOCTOR_METRICS = {
  /** The default period: the last 90 days. */
  defaultPeriodDays: 90,
  /** Below this many cases in the period: "Too few cases to compare", counts only, no next step. */
  minCases: 20,
  /** Beta-binomial prior: this many pseudo-cases at the lab-wide rate pull a small count toward it. */
  priorStrength: 20,
  /** Below this many shipped proceeded-after-flag cases in the lab's history, use the assumed rate. */
  minProceededForRate: 20,
  /** Remake rate after "Proceed as is" on a clearance flag; see the arithmetic above. */
  assumedProceededRemakeRate: 0.07,
  /** Direct cost of one remake to the lab (labour and material), in US dollars. */
  averageRemakeCostUsd: 70,
  /** An adjusted clearance-flag rate at or above this multiple of the lab's suggests the prep reference. */
  flagRateRatioForReference: 1.5,
  /** A median response (request sent to answer) above this many minutes suggests a callback window. */
  slowResponseMinutes: 60,
  /** ...but only on at least this many answered requests. */
  minResponsesForCallback: 10,
  /**
   * Open-access teaching material on posterior crown preparation, including
   * occlusal reduction (MedEdPORTAL, via PubMed Central). Not a manufacturer
   * or a lab. Checked 2026-12-19: `curl -sIL` returns a final 200.
   */
  prepReference: {
    title:
      'Prep-Along Facilitated Posterior Crown Preparation in the Preclinical Dental Setting: A Multimedia Approach',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6543926/',
  },
} as const;
