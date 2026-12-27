# openai-agents: notes in a tool docstring never reach the model

    python repro.py

Needs `openai-agents`. No API key: the model is the SDK's own `ScriptedModel`, and the script prints the tool description it received.

openai-agents 0.30.0 and main 9c8584ef print `'Refund an order.'`. The `Important:` block and the line after `Args:` are gone.
