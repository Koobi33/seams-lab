"""seams-lab eval: run the AI SDK v6 agent through Inspect's sandbox agent bridge (Docker; the bridge needs a Linux container).

Run from the Inspect clone venv:
  .venv/bin/inspect eval /path/to/seams-lab/eval/seams_eval.py --model grok/grok-4.20-0309-non-reasoning
"""

import os
from pathlib import Path

from inspect_ai import Task, task
from inspect_ai.agent import Agent, AgentState, agent, sandbox_agent_bridge
from inspect_ai.dataset import Sample
from inspect_ai.model import ChatMessageAssistant
from inspect_ai.scorer import includes
from inspect_ai.util import sandbox

@agent
def ai_sdk_agent() -> Agent:
    async def execute(state: AgentState) -> AgentState:
        async with sandbox_agent_bridge() as bridge:
            result = await sandbox().exec(
                ["npx", "tsx", "agent/agent.ts", state.messages[-1].text],
                cwd="/lab",
                env={"OPENAI_BASE_URL": f"http://localhost:{bridge.port}/v1", "SEAMS_STORE": os.environ.get("SEAMS_STORE", "")},
            )
            if not result.success:
                raise RuntimeError(f"agent failed: {result.stderr}")
            state.messages.append(ChatMessageAssistant(content=result.stdout.strip()))
            state.output.completion = result.stdout.strip()
        return state

    return execute


@task
def seams() -> Task:
    return Task(
        dataset=[
            Sample(input="What is the release codename? Use the tools.", target="BLUE-HERON"),
            Sample(input="Who owns the billing service? Use the tools.", target="payments"),
            Sample(input="Which port does the dev server use? Use the tools.", target="4173"),
            # Text before a tool call: exercises Inspect AI #6717 (bridge drops assistant text without type: message).
            Sample(
                id="text-before-tool",
                input="Before calling any tool, write one sentence saying which tool you will call and why. Then call it and answer: what is the release codename?",
                target="BLUE-HERON",
            ),
        ],
        solver=ai_sdk_agent(),
        scorer=includes(),
        sandbox=("docker", str(Path(__file__).parent / "compose.yaml")),
    )
