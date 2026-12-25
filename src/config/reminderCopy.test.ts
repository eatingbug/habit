import { reminderBody } from './reminderCopy';

describe('reminderBody', () => {
  it.each([
    [{ kind: 'count', floor: 10, floorUnit: '쪽' }, '10쪽이면 충분해요'],
    [{ kind: 'count', floor: 5, floorUnit: '회' }, '5회면 충분해요'],
    [{ kind: 'count', floor: 1.5, floorUnit: 'km' }, '1.5km면 충분해요'],
    [{ kind: 'binary', floor: 1, floorUnit: 'time' }, '한 번이면 충분해요'],
  ] as const)('%j', (habit, body) => {
    expect(reminderBody(habit)).toBe(body);
  });
});
