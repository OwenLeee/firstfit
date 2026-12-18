import {
  FieldSource,
  type Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';

/** The fields of an AutoSendPolicy the match reads. */
export type PolicyLite = {
  id: string;
  number: number;
  enabled: boolean;
  findingType: QcFindingType;
  material: Material;
  maxSeverity: Severity;
  templateId: string;
  templateVersion: number;
  language: string;
};

export type AutoPolicyInput = {
  findings: { id: string; type: QcFindingType; severity: Severity }[];
  material: Material | null;
  materialSource: FieldSource | null;
  doctor: { language: string; prefersCall: boolean };
  policies: PolicyLite[];
};

/** Why a flagged case went to a technician instead of being sent. */
export type ReviewReason =
  | 'no_policy'
  | 'rx_issue'
  | 'multiple_findings'
  | 'doctor_prefers_call'
  | 'template_failed_guardrail'
  | 'template_unavailable'
  | 'policy_disabled';

const SEVERITY_RANK: Record<Severity, number> = {
  [Severity.LOW]: 0,
  [Severity.MEDIUM]: 1,
  [Severity.HIGH]: 2,
};

/** Material sources the lab trusts without a technician looking. */
const AUTO_SOURCES = new Set<FieldSource>([
  FieldSource.STRUCTURED,
  FieldSource.LLM,
]);

const isRx = (t: QcFindingType) => t !== QcFindingType.CLEARANCE;

/**
 * The pre-approved policy under which a flagged case may be sent to the
 * dentist without a technician, or null. All must hold: exactly one finding
 * and it is a clearance finding; the material came from the structured Rx or
 * the notes; the doctor does not prefer a call; and an enabled policy covers
 * that finding type and material, at least this severity, in the doctor's
 * language.
 */
export function matchAutoPolicy(i: AutoPolicyInput): PolicyLite | null {
  if (i.findings.length !== 1) return null;
  const [finding] = i.findings;
  if (finding.type !== QcFindingType.CLEARANCE) return null;
  if (i.material === null || i.materialSource === null) return null;
  if (!AUTO_SOURCES.has(i.materialSource)) return null;
  if (i.doctor.prefersCall) return null;
  return (
    i.policies.find(
      (p) =>
        p.enabled &&
        p.findingType === finding.type &&
        p.material === i.material &&
        SEVERITY_RANK[finding.severity] <= SEVERITY_RANK[p.maxSeverity] &&
        p.language === i.doctor.language,
    ) ?? null
  );
}

/**
 * The reason recorded when matchAutoPolicy found nothing, most specific
 * first: an Rx issue, several findings, a doctor who prefers a call, a
 * matching policy that is switched off, otherwise no policy.
 */
export function reviewReason(
  i: AutoPolicyInput,
): Exclude<ReviewReason, 'template_failed_guardrail' | 'template_unavailable'> {
  if (i.findings.some((f) => isRx(f.type))) return 'rx_issue';
  if (i.findings.length > 1) return 'multiple_findings';
  if (i.doctor.prefersCall) return 'doctor_prefers_call';
  const [finding] = i.findings;
  if (
    finding &&
    i.policies.some(
      (p) =>
        !p.enabled &&
        p.findingType === finding.type &&
        p.material === i.material,
    )
  ) {
    return 'policy_disabled';
  }
  return 'no_policy';
}
