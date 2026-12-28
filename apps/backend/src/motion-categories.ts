import { z } from 'zod';

// Wire values are intentionally closed. Never accept raw model output or
// arbitrary metadata from a reporting device.
export const motionCategory = z.enum([
  'person',
  'car',
  'bicycle',
  'dog',
  'cat',
]);
export const motionCategories = z
  .array(motionCategory)
  .max(5)
  .refine((values) => new Set(values).size === values.length);
