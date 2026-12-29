// node repro.mjs postgresql://user:password@localhost:5432/database
// Works in its own schema "underscore_repro" and drops it at the end.
import { InMemoryStore } from "@langchain/langgraph";
import { PostgresStore } from "@langchain/langgraph-checkpoint-postgres/store";
import { PostgresStore as PostgresStore102 } from "postgres-store-1.0.2/store";
import pg from "pg";

const url = process.argv[2] ?? process.env.POSTGRES_URL;
if (!url) throw new Error("Pass a Postgres URL");
const options = { schema: "underscore_repro" };
const memories = ["user_123", "memories"];
const show = (promise) => promise.then((v) => JSON.stringify(v?.value ?? v) ?? "ok", (e) => `throws ${e.message}`);

const memory = new InMemoryStore();
const old = PostgresStore102.fromConnString(url, options);
const store = PostgresStore.fromConnString(url, options);
try {
  await old.setup();
  await store.setup();

  console.log("InMemoryStore  put:   ", await show(memory.put(memories, "2", { text: "lives at 12 Oak Street" })));
  console.log("PostgresStore  put:   ", await show(store.put(memories, "2", { text: "lives at 12 Oak Street" })));

  console.log("\nAn item saved with 1.0.2, then the upgrade:");
  await old.put(memories, "1", { text: "allergic to peanuts" });
  console.log("1.0.2          get:   ", await show(old.get(memories, "1")));
  console.log("PostgresStore  list:  ", await show(store.listNamespaces({})));
  console.log("PostgresStore  get:   ", await show(store.get(memories, "1")));
  console.log("PostgresStore  search:", await show(store.search(memories)));
  console.log("PostgresStore  delete:", await show(store.delete(memories, "1")));
} finally {
  await old.stop();
  await store.stop();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA IF EXISTS underscore_repro CASCADE");
  await client.end();
}
