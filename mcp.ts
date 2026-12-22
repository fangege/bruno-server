import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createBrunoMcp } from './mcp-tools.ts';
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.BRUNO_PORT ?? 3100);
await createBrunoMcp(port).connect(new StdioServerTransport());
