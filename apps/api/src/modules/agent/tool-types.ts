import type { ToolPreview } from '@sauda/shared';
import { z } from 'zod';
import type { ItemsService } from '../items/public.js';
import type { StockService } from '../stock/public.js';
import type { ToolActor } from './types.js';

/** What a tool needs from the rest of the app, typed only by public exports. */
export interface ToolServices {
  items: ItemsService;
  stock: StockService;
}

/**
 * A tool is the only way the model can change shop data, and every tool has
 * two halves:
 *
 * - `propose` runs when the model asks. It validates the arguments, reads the
 *   current values and returns a plain-English preview. It never writes.
 * - `commit` runs only after the owner approves, and re-reads the record so a
 *   preview that went stale cannot overwrite newer data.
 */
export interface Tool {
  /** What the model sees. */
  readonly definition: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
  /** Marks a tool that only reads; the loop may keep going after it. */
  readonly readOnly?: boolean;
  propose(shopId: string, raw: unknown): Promise<ToolProposal>;
  commit(actor: ToolActor, stored: unknown): Promise<string>;
}

/** A preview plus the validated values that the commit will later re-check. */
export interface ToolProposal {
  preview: ToolPreview;
  args: Record<string, unknown>;
}

export type ToolFactory = (services: ToolServices) => Tool;

/** Wraps a Zod schema so tools can share one validation path. */
export function schemaFor<T>(schema: z.ZodType<T>): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
  const { $schema: _schema, ...rest } = json;
  return rest;
}