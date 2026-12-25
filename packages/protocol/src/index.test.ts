import { describe, expect, it } from 'vitest';
import { claimChoiceSchema, practiceOptsSchema, roomConfigSchema, roomIdSchema, turnActionSchema } from './index';

describe('protocol validation', () => {
  it('accepts legal payloads', () => {
    expect(turnActionSchema.safeParse({ type: 'discard', tile: 5 }).success).toBe(true);
    expect(turnActionSchema.safeParse({ type: 'win' }).success).toBe(true);
    expect(claimChoiceSchema.safeParse({ type: 'chi', tiles: [3, 4] }).success).toBe(true);
    expect(claimChoiceSchema.safeParse({ type: 'pass' }).success).toBe(true);
    expect(roomConfigSchema.safeParse({ base: 100, turnMs: 15000 }).success).toBe(true);
    expect(practiceOptsSchema.safeParse({ aiLevel: 'novice' }).success).toBe(true);
    expect(roomIdSchema.safeParse('0423').success).toBe(true);
  });

  it('rejects illegal payloads', () => {
    expect(turnActionSchema.safeParse({ type: 'discard', tile: 34 }).success).toBe(false); // 花牌不能打
    expect(turnActionSchema.safeParse({ type: 'discard', tile: 1.5 }).success).toBe(false);
    expect(turnActionSchema.safeParse({ type: 'discard' }).success).toBe(false);
    expect(turnActionSchema.safeParse({ type: 'discard', tile: 1, extra: 1 }).success).toBe(false);
    expect(turnActionSchema.safeParse({ type: 'peek' }).success).toBe(false);
    expect(claimChoiceSchema.safeParse({ type: 'chi', tiles: [3] }).success).toBe(false);
    expect(claimChoiceSchema.safeParse(null).success).toBe(false);
    expect(roomConfigSchema.safeParse({ turnMs: 1 }).success).toBe(false);
    expect(practiceOptsSchema.safeParse({ aiLevel: 'god' }).success).toBe(false);
    expect(roomIdSchema.safeParse('12a4').success).toBe(false);
    expect(roomIdSchema.safeParse(1234).success).toBe(false);
  });
});
