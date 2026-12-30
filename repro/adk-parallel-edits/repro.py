"""Three edits of one file in one model response. Every EditFile call answers ok, one edit is left in the file.

No API key needed: the model is scripted.
"""

import asyncio
from pathlib import Path
import tempfile

from google.adk.agents import LlmAgent
from google.adk.environment import LocalEnvironment
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools.environment import EnvironmentToolset
from google.genai import types


class ScriptedModel(BaseLlm):
  """Marks three invoices as paid with three EditFile calls, then answers."""

  async def generate_content_async(self, llm_request, stream=False):
    if llm_request.contents[-1].parts[0].function_response:
      parts = [types.Part(text="All three invoices are marked as paid.")]
    else:
      parts = [
          types.Part.from_function_call(
              name="EditFile",
              args={
                  "path": "report.csv",
                  "old_string": f"{invoice},open",
                  "new_string": f"{invoice},paid",
              },
          )
          for invoice in ("jan1", "feb1", "mar1")
      ]
    yield LlmResponse(content=types.Content(role="model", parts=parts))


async def main():
  with tempfile.TemporaryDirectory() as folder:
    report = Path(folder) / "report.csv"
    report.write_text("jan1,open\nfeb1,open\nmar1,open\n")
    environment = LocalEnvironment(working_dir=Path(folder))
    agent = LlmAgent(
        name="bookkeeper",
        model=ScriptedModel(model="scripted"),
        tools=[EnvironmentToolset(environment=environment)],
    )
    runner = InMemoryRunner(agent=agent)
    events = await runner.run_debug("Mark all three as paid.", quiet=True)
    for event in events:
      for part in event.content.parts:
        if part.function_response:
          print("EditFile:", part.function_response.response)
        if part.text:
          print("answer:  ", part.text)
    print("file:    ", report.read_text().split())


asyncio.run(main())
