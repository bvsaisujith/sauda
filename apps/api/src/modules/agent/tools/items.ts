import { z } from 'zod';
import { AgentError } from '../agent-errors.js';
import { schemaFor, type Tool, type ToolServices } from '../tool-types.js';

const rupees = (paise: number): string => `₹${(paise / 100).toFixed(2)}`;

function quantity(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}

// ---- search_items ---------------------------------------------------------

const searchInput = z.object({
  name: z.string().trim().min(1).max(120).describe('Words from the item name the owner said'),
});

export function searchItemsTool({ items }: ToolServices): Tool {
  return {
    definition: {
      name: 'search_items',
      description:
        'Find items in this shop by name. Call this before changing a price or stock so you use the right item id.',
      parameters: schemaFor(searchInput),
    },
    readOnly: true,

    async propose(shopId, raw) {
      const input = searchInput.parse(raw);
      const all = await items.list(shopId);
      const wanted = input.name.toLowerCase();
      const matches = all.filter((item) => item.name.toLowerCase().includes(wanted)).slice(0, 10);

      if (matches.length === 0) {
        throw new AgentError('item-not-found', `I could not find "${input.name}" in your items`);
      }

      const lines = matches.map(
        (item) => `${item.id} | ${item.name} | ${item.baseUnit} | ${rupees(item.sellPricePaise)}`,
      );

      return {
        preview: {
          summary:
            matches.length === 1
              ? `Found one item: ${matches[0]?.name ?? ''}`
              : `Found ${matches.length} items. Use the id from this list.`,
          changes: [{ label: 'matches', before: String(all.length), after: lines.join('\n') }],
        },
        args: { matches: matches.map((item) => ({ id: item.id, name: item.name })) },
      };
    },

    async commit() {
      throw new AgentError('unknown-tool', 'search_items only reads and is never committed');
    },
  };
}

// ---- get_stock ------------------------------------------------------------

const stockInput = z.object({
  itemId: z.string().min(1).describe('Item id returned by search_items'),
});

export function getStockTool({ items, stock }: ToolServices): Tool {
  return {
    definition: {
      name: 'get_stock',
      description: 'Report the stock on hand and the selling price of one item.',
      parameters: schemaFor(stockInput),
    },
    readOnly: true,

    async propose(shopId, raw) {
      const input = stockInput.parse(raw);
      const item = await items.get(shopId, input.itemId);
      const onHand = await stock.onHand(shopId, item.id);

      return {
        preview: {
          summary: `${item.name}: ${quantity(onHand)} ${item.baseUnit} in stock at ${rupees(item.sellPricePaise)}`,
          changes: [
            {
              label: 'on hand',
              before: String(onHand),
              after: `${quantity(onHand)} ${item.baseUnit}`,
            },
          ],
        },
        args: { itemId: item.id, onHand },
      };
    },

    async commit() {
      throw new AgentError('unknown-tool', 'get_stock only reads and is never committed');
    },
  };
}

// ---- set_item_price -------------------------------------------------------

const priceInput = z.object({
  itemId: z.string().min(1).describe('Item id from search_items'),
  priceRupees: z.number().positive().max(1_000_000).describe('New selling price in rupees'),
});

const priceStored = z.object({
  itemId: z.string(),
  oldPaise: z.number().int(),
  newPaise: z.number().int().positive(),
});

export function setItemPriceTool({ items }: ToolServices): Tool {
  return {
    definition: {
      name: 'set_item_price',
      description:
        'Change the SELLING price of one existing item. Use search_items first to get the item id. Never use it for buying price, stock or orders.',
      parameters: schemaFor(priceInput),
    },

    async propose(shopId, raw) {
      const input = priceInput.parse(raw);
      const item = await items.get(shopId, input.itemId);
      const newPaise = Math.round(input.priceRupees * 100);

      if (item.archivedAt !== null) {
        throw new AgentError('item-not-found', `${item.name} is archived and cannot be repriced`);
      }
      if (newPaise < 1) {
        throw new AgentError('invalid-price', 'The price is too small');
      }
      if (newPaise === item.sellPricePaise) {
        throw new AgentError('invalid-price', `${item.name} already sells at ${rupees(newPaise)}`);
      }

      return {
        preview: {
          summary: `${item.name}: selling price ${rupees(item.sellPricePaise)} → ${rupees(newPaise)} per ${item.baseUnit}`,
          changes: [
            {
              label: `${item.name} selling price`,
              before: rupees(item.sellPricePaise),
              after: `${rupees(newPaise)} per ${item.baseUnit}`,
            },
          ],
        },
        args: { itemId: item.id, oldPaise: item.sellPricePaise, newPaise },
      };
    },

    async commit(actor, stored) {
      const args = priceStored.parse(stored);
      const current = await items.get(actor.shopId, args.itemId);

      if (current.archivedAt !== null || current.sellPricePaise !== args.oldPaise) {
        throw new AgentError('preview-stale', 'This item changed. Please say the command again.');
      }

      await items.update(actor, args.itemId, { sellPricePaise: args.newPaise });

      return `${current.name} now sells at ${rupees(args.newPaise)} per ${current.baseUnit}`;
    },
  };
}
