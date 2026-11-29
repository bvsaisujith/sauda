import { z } from 'zod';
import { AgentError } from '../agent-errors.js';
import { schemaFor, type Tool, type ToolServices } from '../tool-types.js';

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

const receiveInput = z.object({
  itemId: z.string().min(1).describe('Item id from search_items'),
  quantity: z.number().positive().max(1_000_000).describe('How much arrived'),
  unitCostRupees: z
    .number()
    .min(0)
    .max(1_000_000)
    .optional()
    .describe('Cost per unit in rupees, only if the owner said it'),
  note: z.string().trim().max(200).optional(),
});

const receiveStored = z.object({
  itemId: z.string(),
  quantity: z.number(),
  unitCostPaise: z.number().int(),
  note: z.string().nullable(),
  expectedOnHand: z.number(),
});

export function receiveStockTool({ items, stock }: ToolServices): Tool {
  return {
    definition: {
      name: 'receive_stock',
      description:
        'Add stock that arrived for one existing item. Use search_items first for the item id. Never use it to remove stock.',
      parameters: schemaFor(receiveInput),
    },

    async propose(shopId, raw) {
      const input = receiveInput.parse(raw);
      const item = await items.get(shopId, input.itemId);
      const onHand = await stock.onHand(shopId, item.id);
      const unitCostPaise =
        input.unitCostRupees === undefined
          ? item.buyPricePaise
          : Math.round(input.unitCostRupees * 100);
      const after = Math.round((onHand + input.quantity) * 1000) / 1000;

      return {
        preview: {
          summary: `${item.name}: stock ${onHand} → ${after} ${item.baseUnit} (${input.quantity} received)`,
          changes: [
            {
              label: `${item.name} stock`,
              before: `${onHand} ${item.baseUnit}`,
              after: `${after} ${item.baseUnit}`,
            },
            {
              label: 'cost per unit',
              before: rupees(item.buyPricePaise),
              after: rupees(unitCostPaise),
            },
          ],
        },
        args: {
          itemId: item.id,
          quantity: input.quantity,
          unitCostPaise,
          note: input.note ?? null,
          expectedOnHand: onHand,
        },
      };
    },

    async commit(actor, stored) {
      const args = receiveStored.parse(stored);
      const item = await items.get(actor.shopId, args.itemId);
      const onHand = await stock.onHand(actor.shopId, args.itemId);

      if (item.archivedAt !== null) {
        throw new AgentError('item-not-found', `${item.name} is archived`);
      }
      if (onHand !== args.expectedOnHand) {
        throw new AgentError('preview-stale', 'Stock changed. Please say the command again.');
      }

      const result = await stock.receive(actor, {
        itemId: args.itemId,
        quantity: args.quantity,
        unitCostPaise: args.unitCostPaise,
        note: args.note ?? undefined,
      });

      return `${item.name}: received ${args.quantity} ${item.baseUnit}, ${result.onHand} now in stock`;
    },
  };
}
