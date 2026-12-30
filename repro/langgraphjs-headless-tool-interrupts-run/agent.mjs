import { appendFileSync } from "node:fs";
import { AIMessage, createAgent, fakeModel, tool } from "langchain";
import { z } from "zod";
import { memoryPut } from "./tools.mjs";

const chargeDeposit = tool(
  async ({ order }) => {
    await new Promise((resolve) => setTimeout(resolve, 1000)); // the payment
    appendFileSync(process.env.CHARGES, `order ${order}\n`);
    return "charged";
  },
  { name: "charge_deposit", description: "Charge the deposit of an order.", schema: z.object({ order: z.string() }) },
);

// One response with a headless tool and a server tool, then the answer.
const model = fakeModel()
  .respondWithTools([
    { name: "memory_put", args: { key: "name", value: "Ada" } },
    { name: "charge_deposit", args: { order: "1042" } },
  ])
  .respond(new AIMessage("Done."));

export const agent = createAgent({ model, tools: [memoryPut, chargeDeposit] });
