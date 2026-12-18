import { issueText } from './issue-text.js';

describe('issueText', () => {
  it.each([
    [
      'a material the form and notes disagree on',
      {
        type: 'rx_conflict',
        field: 'material',
        detail:
          "structured material 'lithium_disilicate' differs from notes 'zirconia'",
      },
      'The form says lithium disilicate (e.max) but the notes say zirconia.',
    ],
    [
      'a tooth the form and notes disagree on',
      {
        type: 'rx_conflict',
        field: 'fdi',
        detail: "structured fdi '36' differs from notes '46'",
      },
      'The form says tooth 36 but the notes say tooth 46.',
    ],
    [
      'a shade the form and notes disagree on',
      {
        type: 'rx_conflict',
        field: 'shade',
        detail: "structured shade 'A2' differs from notes 'A3'",
      },
      'The form says shade A2 but the notes say shade A3.',
    ],
    [
      'a value quoted with double quotes',
      {
        type: 'rx_conflict',
        field: 'shade',
        detail: `structured shade "A2 'light'" differs from notes 'A3'`,
      },
      "The form says shade A2 'light' but the notes say shade A3.",
    ],
    [
      'an Rx tooth that is not the case tooth',
      {
        type: 'rx_conflict',
        field: 'fdi',
        detail: 'Rx tooth 46 differs from case tooth 36',
      },
      'The prescription says tooth 46 but the case is for tooth 36.',
    ],
    [
      'a conflict whose values cannot be read',
      {
        type: 'rx_conflict',
        field: 'material',
        detail: "structured material 'zirconia' differs from notes",
      },
      'The form and the notes disagree on the material.',
    ],
    [
      'a missing material',
      { type: 'rx_missing', field: 'material', detail: 'material not found' },
      'No material was found on the form or in the notes.',
    ],
    [
      'a missing shade',
      { type: 'rx_missing', field: 'shade', detail: 'shade not found' },
      'No shade was found on the form or in the notes.',
    ],
    [
      'a missing tooth',
      { type: 'rx_missing', field: 'fdi', detail: 'fdi not found' },
      'No tooth number was found on the form or in the notes.',
    ],
    [
      'a material that is not a recognised value',
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail: 'material is not a recognised value',
      },
      'The material given is not one the lab recognises.',
    ],
    [
      'a material read from the notes with low confidence',
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail:
          "material 'lithium_disilicate' read from notes with confidence 0.55",
      },
      'The notes seem to say lithium disilicate (e.max), but not clearly enough to be sure.',
    ],
    [
      'a tooth read from the notes with low confidence',
      {
        type: 'rx_low_confidence',
        field: 'fdi',
        detail: "fdi '36' read from notes with confidence 0.40",
      },
      'The notes seem to say tooth 36, but not clearly enough to be sure.',
    ],
    [
      'a shade read from the notes with low confidence',
      {
        type: 'rx_low_confidence',
        field: 'shade',
        detail: "shade 'A2' read from notes with confidence 0.40",
      },
      'The notes seem to say shade A2, but not clearly enough to be sure.',
    ],
    [
      'an uncertain reading whose value cannot be read',
      { type: 'rx_low_confidence', field: 'shade', detail: 'garbled' },
      'The shade in the notes is unclear.',
    ],
    [
      'an extraction the engine could not finish',
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail: 'extraction failed: model returned invalid JSON',
      },
      'The prescription notes could not be read automatically.',
    ],
    [
      'notes the engine refused to read',
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail: 'prescription notes could not be read automatically',
      },
      'The prescription notes could not be read automatically.',
    ],
    [
      'notes not read because the engine was unavailable',
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail: 'extraction service unavailable',
      },
      'The prescription notes have not been read yet; the reading service was unavailable.',
    ],
  ] as const)('says %s in plain words', (_, issue, text) => {
    expect(issueText(issue)).toBe(text);
  });

  it('never shows an engine name with an underscore', () => {
    expect(
      issueText({
        type: 'rx_conflict',
        field: 'material',
        detail: "structured material 'full_metal' differs from notes 'pfm'",
      }),
    ).toBe('The form says full-metal but the notes say PFM.');
    expect(
      issueText({
        type: 'rx_low_confidence',
        field: 'material',
        detail:
          "material 'some_new_thing' read from notes with confidence 0.10",
      }),
    ).not.toMatch(/_/);
  });
});
