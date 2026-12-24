import { z } from 'zod';

// No control or bidi-override characters: they can disguise a name in lists
export const visibleText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\u202A-\u202E\u2066-\u2069]+$/u, 'Text has hidden characters');

export const personNameSchema = visibleText(100);
