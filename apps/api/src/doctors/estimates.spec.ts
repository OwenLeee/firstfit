import { guaranteeCostDto, preventedDto } from './doctors.service.js';

/** The figure the inputs on screen give: each value read as a number, multiplied, to the cent. */
function fromInputs(values: string[]): number {
  const product = values
    .map((v) => {
      const fraction = /^(\d+) ÷ (\d+)/.exec(v);
      if (fraction) return Number(fraction[1]) / Number(fraction[2]);
      if (v.endsWith('%')) return Number(v.slice(0, -1)) / 100;
      return Number(v.replace('$', ''));
    })
    .reduce((a, b) => a * b, 1);
  return Math.round(product * 100) / 100;
}

describe('estimates as shown', () => {
  it('the prevented figure equals its inputs on screen multiplied, with the lab rate', () => {
    const dto = preventedDto({
      usd: (9 * 10 * 70) / 143,
      rescans: 9,
      rate: 10 / 143,
      rateSource: { kind: 'lab', remade: 10, proceeded: 143 },
      costUsd: 70,
    });
    expect(dto.inputs.map((i) => i.value)).toEqual([
      '9',
      '10 ÷ 143 (≈ 7.0%)',
      '$70',
    ]);
    expect(dto.usd).toBe(44.06);
    expect(fromInputs(dto.inputs.map((i) => i.value))).toBe(dto.usd);
  });

  it('the prevented figure equals its inputs on screen multiplied, with the assumed rate', () => {
    const dto = preventedDto({
      usd: 4 * 0.07 * 70,
      rescans: 4,
      rate: 0.07,
      rateSource: { kind: 'assumed' },
      costUsd: 70,
    });
    expect(dto.inputs[1]).toMatchObject({ value: '7%', source: 'assumed' });
    expect(fromInputs(dto.inputs.map((i) => i.value))).toBe(dto.usd);
  });

  it('the guarantee cost equals its inputs on screen', () => {
    const dto = guaranteeCostDto({
      usd: 210,
      covered: 2,
      goodwill: 1,
      costUsd: 70,
    });
    const [covered, goodwill, cost] = dto.inputs.map((i) =>
      Number(i.value.replace('$', '')),
    );
    expect((covered + goodwill) * cost).toBe(dto.usd);
    // The period is the cases' scan dates, not the dates of the decisions.
    expect(dto.inputs[0].source).toBe(
      "Lab decisions on remakes of this dentist's cases scanned in the period",
    );
  });
});
