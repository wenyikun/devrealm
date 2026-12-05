import { z } from 'zod';

export const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const name = z.string().trim().min(1).max(36);
export const short = z.string().trim().min(1).max(160);
export const count = z.number().int().nonnegative();
