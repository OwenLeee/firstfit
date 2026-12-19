import { BadRequestException } from '@nestjs/common';
import { DOCTOR_PERIODS, type DoctorPeriod } from './dto.js';

/** `period`: `90d` (the default) or `all`; anything else, or a repeated value, is refused. */
export function parseDoctorPeriod(query: unknown): DoctorPeriod {
  const q = (query ?? {}) as Record<string, unknown>;
  if (q.period === undefined) return '90d';
  if (!DOCTOR_PERIODS.includes(q.period as DoctorPeriod)) {
    throw new BadRequestException(
      `period must be one of ${DOCTOR_PERIODS.join(', ')}`,
    );
  }
  return q.period as DoctorPeriod;
}
