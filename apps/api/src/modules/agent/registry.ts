import type { ChatToolDefinition } from '@sauda/shared';
import { AgentError } from './agent-errors.js';
import type { Tool, ToolServices } from './tool-types.js';
import { getStockTool, searchItemsTool, setItemPriceTool } from './tools/items.js';
import { receiveStockTool } from './tools/stock.js';

/** Add a tool here and it becomes available to the model. */
export function createTools(services: ToolServices): readonly Tool[] {
  const tools = [
    searchItemsTool(services),
    getStockTool(services),
    setItemPriceTool(services),
    receiveStockTool(services),
  ];

  assertRegistry(tools);

  return tools;
}

export function toolDefinitions(tools: readonly Tool[]): ChatToolDefinition[] {
  return tools.map((tool) => ({ ...tool.definition }));
}

export function findTool(tools: readonly Tool[], name: string): Tool {
  const tool = tools.find((candidate) => candidate.definition.name === name);

  if (!tool) {
    throw new AgentError('unknown-tool', `I cannot ${name} yet`);
  }

  return tool;
}

/**
 * Duplicate or malformed tool names would make the model's choice ambiguous,
 * so a bad registry fails at startup rather than mid-command.
 */
export function assertRegistry(tools: readonly Tool[]): void {
  const seen = new Set<string>();

  for (const tool of tools) {
    const name = tool.definition.name;

    if (name.trim() === '' || !/^[a-z][a-z0-9_]*$/.test(name)) {
      throw new Error(`Tool name "${name}" must be lower snake case`);
    }
    if (seen.has(name)) {
      throw new Error(`Duplicate tool name "${name}"`);
    }

    seen.add(name);
  }
}