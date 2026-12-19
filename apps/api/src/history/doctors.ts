import { REFERENCE_IDS } from '../reference/reference-data.js';

/**
 * How a synthetic dentist's cases are drawn. `caseWeight` is their share of
 * the history relative to the others (`fixedCases` instead pins a count);
 * `clearanceFlagRate` is the chance a zirconia or full-metal scan is
 * clearance-flagged (x1.6 for lithium disilicate and PFM, whose threshold is
 * 1.5 mm); `otherRemakeRate` is the chance a shipped case comes back for a
 * reason other than clearance; `responseMedianMin` is the median time from
 * sending a decision request to the answer.
 */
export type DoctorProfile = {
  caseWeight: number;
  fixedCases?: number;
  clearanceFlagRate: number;
  otherRemakeRate: number;
  responseMedianMin: number;
};

export type HistoryDoctor = {
  id: string;
  displayName: string;
  profile: DoctorProfile;
};

const id = (n: number) =>
  `00000000-0000-4000-8000-00000000d0${String(n).padStart(2, '0')}`;

type Row = [
  displayName: string,
  caseWeight: number,
  clearanceFlagRate: number,
  otherRemakeRate: number,
  responseMedianMin: number,
];

/**
 * The 28 synthetic dentists after Lee and Novak, ids ...d003 to ...d030.
 * Most clearance-flag rates fall in 0.06-0.15, three sit at 0.22-0.28;
 * most other-reason remake rates fall in 0.01-0.03, three at 0.06-0.10.
 * Haddad has exactly 12 cases (too few to compare); Moreau answers slowly.
 */
const OTHERS: Row[] = [
  ['Dr. P. Haddad', 0, 0.1, 0.02, 30],
  ['Dr. J. Moreau', 2.4, 0.15, 0.02, 180],
  ['Dr. S. Okafor', 1.1, 0.24, 0.02, 22],
  ['Dr. R. Lindqvist', 0.9, 0.08, 0.015, 35],
  ['Dr. K. Tanaka', 1.2, 0.11, 0.02, 14],
  ['Dr. L. Fischer', 0.8, 0.09, 0.08, 40],
  ['Dr. N. Patel', 1.3, 0.13, 0.025, 18],
  ['Dr. E. Rossi', 0.7, 0.07, 0.01, 26],
  ['Dr. T. Nguyen', 1.0, 0.12, 0.02, 12],
  ['Dr. H. Schmidt', 0.9, 0.1, 0.03, 45],
  ['Dr. C. Alvarez', 1.1, 0.06, 0.015, 20],
  ['Dr. D. Kowalski', 0.8, 0.27, 0.025, 28],
  ['Dr. F. Mensah', 1.0, 0.14, 0.02, 16],
  ["Dr. G. O'Brien", 0.6, 0.09, 0.01, 38],
  ['Dr. I. Petrov', 1.2, 0.11, 0.03, 24],
  ['Dr. Y. Cohen', 0.9, 0.08, 0.06, 19],
  ['Dr. B. Silva', 1.0, 0.13, 0.02, 31],
  ['Dr. V. Andersen', 0.7, 0.1, 0.015, 27],
  ['Dr. W. Chen', 1.4, 0.07, 0.02, 11],
  ['Dr. O. Dubois', 0.8, 0.12, 0.025, 33],
  ['Dr. U. Kaya', 1.0, 0.15, 0.02, 21],
  ['Dr. Z. Hosseini', 0.9, 0.09, 0.01, 17],
  ['Dr. Q. Murphy', 1.1, 0.11, 0.03, 42],
  ['Dr. M. Varga', 0.8, 0.22, 0.02, 25],
  ['Dr. S. Ito', 1.0, 0.06, 0.015, 15],
  ['Dr. R. Costa', 0.9, 0.14, 0.02, 29],
  ['Dr. A. Brennan', 0.7, 0.1, 0.025, 36],
  ['Dr. E. Juarez', 1.0, 0.12, 0.1, 23],
];

/** The 30 synthetic dentists: Lee and Novak (seeded reference rows) first. */
export const HISTORY_DOCTORS: readonly HistoryDoctor[] = [
  {
    id: REFERENCE_IDS.doctorLee,
    displayName: 'Dr. A. Lee',
    profile: {
      caseWeight: 1.6,
      clearanceFlagRate: 0.35,
      otherRemakeRate: 0.02,
      responseMedianMin: 6,
    },
  },
  {
    id: REFERENCE_IDS.doctorNovak,
    displayName: 'Dr. M. Novak',
    profile: {
      caseWeight: 1.2,
      clearanceFlagRate: 0.09,
      otherRemakeRate: 0.02,
      responseMedianMin: 20,
    },
  },
  ...OTHERS.map(
    (
      [
        displayName,
        caseWeight,
        clearanceFlagRate,
        otherRemakeRate,
        responseMedianMin,
      ],
      i,
    ) => ({
      id: id(i + 3),
      displayName,
      profile: {
        caseWeight,
        ...(displayName === 'Dr. P. Haddad' && { fixedCases: 12 }),
        clearanceFlagRate,
        otherRemakeRate,
        responseMedianMin,
      },
    }),
  ),
];
