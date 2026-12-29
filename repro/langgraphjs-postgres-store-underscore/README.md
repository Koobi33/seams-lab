# LangGraph.js: PostgresStore refuses user ids with an underscore

An assistant keeps what it knows about a guest under `[userId, "memories"]`. Ids such as `user_123` work with `InMemoryStore`. `PostgresStore` has refused them since `@langchain/langgraph-checkpoint-postgres` 1.0.3, so items saved with 1.0.2 can't be read or deleted after the upgrade.

```
npm install
node repro.mjs postgresql://user:password@localhost:5432/database
```

The script works in its own schema and drops it at the end. With 1.3.0 (messages shortened):

```
InMemoryStore  put:    ok
PostgresStore  put:    throws Invalid namespace label 'user_123' ...

An item saved with 1.0.2, then the upgrade:
1.0.2          get:    {"text":"allergic to peanuts"}
PostgresStore  list:   [["user_123","memories"]]
PostgresStore  get:    throws Invalid namespace label 'user_123' ...
PostgresStore  search: throws Invalid namespace label 'user_123' ...
PostgresStore  delete: throws Invalid namespace label 'user_123' ...
```
