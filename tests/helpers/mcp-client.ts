import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolContext } from '../../src/mcp/context.js';
import { createFleetServer } from '../../src/mcp/server.js';

export interface ToolOutcome {
  isError: boolean;
  /** Parsed `structuredContent`; undefined for errors. */
  data: Record<string, unknown> | undefined;
  /** All text blocks joined: what a model would actually read. */
  text: string;
}

export interface TestClient {
  client: Client;
  call(name: string, args?: Record<string, unknown>): Promise<ToolOutcome>;
}

/** Connects a real MCP client to a fleet server over the SDK's in-memory transport. */
export function connectTestClient(context: ToolContext): Promise<TestClient> {
  return connectToServer(createFleetServer(context));
}

/** Connects a real MCP client to any server over the SDK's in-memory transport. */
export async function connectToServer(server: McpServer): Promise<TestClient> {
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    client,
    async call(name, args = {}) {
      try {
        const result = await client.callTool({ name, arguments: args });
        const blocks = Array.isArray(result.content) ? (result.content as unknown[]) : [];
        const text = blocks
          .map((block) =>
            typeof block === 'object' && block !== null && 'text' in block
              ? String(block.text)
              : '',
          )
          .join('\n');
        return {
          isError: result.isError === true,
          data: result.structuredContent as Record<string, unknown> | undefined,
          text,
        };
      } catch (error) {
        // Some SDK versions reject invalid arguments as a protocol error instead of a tool error.
        return {
          isError: true,
          data: undefined,
          text: error instanceof Error ? error.message : '',
        };
      }
    },
  };
}
