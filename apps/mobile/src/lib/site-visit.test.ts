import { differenceOf, progressWords, readLength, sendBlocker, toMeasurements } from './site-visit';

jest.mock('expo-file-system', () => ({ File: class {}, Paths: { document: '' } }));
jest.mock('./api', () => ({ api: { request: jest.fn() } }));

describe('BF-141 site visit on the phone (DS-055 item 3)', () => {
  it('reads millimetres and feet and inches', () => {
    expect(readLength('4,010', false)).toBe(4010);
    expect(readLength('10\' 6"', true)).toBe(3200);
    expect(readLength('10 ft 6 in', true)).toBe(3200);
    expect(readLength('abc', false)).toBeNull();
    expect(readLength('', true)).toBeNull();
  });

  it('shows the difference and whether it is outside the tolerance', () => {
    expect(differenceOf(4000, 4015, 20)).toEqual({ diff: 15, outside: false });
    expect(differenceOf(4000, 3950, 20)).toEqual({ diff: -50, outside: true });
  });

  it('says honest progress and blocks sending until every photo is sent', () => {
    const draft = {
      w1: { element_id: 'w1', measured_mm: 4000, note: '', photo_file_ids: ['f1'], pending: [] },
      w2: { element_id: 'w2', measured_mm: null, note: '', photo_file_ids: [], pending: [] },
    };
    expect(progressWords(draft, 14)).toBe('1 of 14 walls measured');
    expect(sendBlocker(draft, 1)).toBeNull();
    expect(sendBlocker({ w1: { ...draft.w1, pending: ['uri'] } }, 1)).toMatch(/waiting to upload/);
    expect(sendBlocker({ w1: { ...draft.w1, photo_file_ids: [] } }, 1)).toMatch(/at least 1 photo/);
    expect(sendBlocker({}, 1)).toMatch(/at least one wall/);
    expect(toMeasurements(draft)).toEqual([
      { element_id: 'w1', measured_mm: 4000, photo_file_ids: ['f1'] },
    ]);
  });
});
