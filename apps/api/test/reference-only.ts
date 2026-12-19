import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
} from '../src/reference/reference-data.js';

/**
 * Clears all case data and every doctor that is not a reference doctor,
 * such as the synthetic history's dentists. The test database is shared by
 * every spec file, so a run that stopped part way must not leave them for
 * the next.
 */
export async function resetToReferenceDoctors(
  prisma: PrismaService,
): Promise<void> {
  await resetCaseData(prisma);
  await prisma.doctor.deleteMany({
    where: {
      id: { notIn: [REFERENCE_IDS.doctorLee, REFERENCE_IDS.doctorNovak] },
    },
  });
}
