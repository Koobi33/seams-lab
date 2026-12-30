import { tool } from "langchain";
import { z } from "zod";

// The headless tool of the docs: the agent sees the schema, the page has the implementation.
export const memoryPut = tool({
  name: "memory_put",
  description: "Store a memory in the user's browser.",
  schema: z.object({ key: z.string(), value: z.unknown() }),
});
