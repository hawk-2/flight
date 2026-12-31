import { describe, expect, it, vi } from 'vitest';
import { keepLast } from './detail';

describe('keepLast', () => {
  it('makes each thing once and drops the one used longest ago', async () => {
    const make = vi.fn(async (key: string) => key.toUpperCase());
    const get = keepLast(2, make);
    expect(await get('a')).toBe('A');
    await get('b');
    await get('a');
    await get('c'); // drops b
    await get('a');
    expect(make.mock.calls.map(([key]) => key)).toEqual(['a', 'b', 'c']);
    await get('b');
    expect(make).toHaveBeenCalledTimes(4);
  });

  it('tries again after a failure', async () => {
    const make = vi.fn(async (_key: string) => 'ok').mockRejectedValueOnce(new Error('offline'));
    const get = keepLast(2, make);
    await expect(get('a')).rejects.toThrow('offline');
    expect(await get('a')).toBe('ok');
  });
});
