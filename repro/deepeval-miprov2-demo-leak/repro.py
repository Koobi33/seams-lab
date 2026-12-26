# deepeval PromptOptimizer(MIPROV2) with an app that knows nothing and can only
# copy an answer when the same question is among the examples in its prompt.
import os
import re

os.environ["DEEPEVAL_TELEMETRY_OPT_OUT"] = "1"

import deepeval
from deepeval.dataset import Golden
from deepeval.metrics import ExactMatchMetric
from deepeval.models import DeepEvalBaseLLM
from deepeval.optimizer import PromptOptimizer
from deepeval.optimizer.algorithms import MIPROV2
from deepeval.optimizer.configs import AsyncConfig, DisplayConfig
from deepeval.prompt import Prompt

INSTRUCTION = "Answer the question.\n{input}"


class Proposer(DeepEvalBaseLLM):
    """Optimizer model: always proposes the same instruction."""

    def load_model(self):
        return self

    def get_model_name(self, *args):
        return "stub"

    def generate(self, prompt, schema=None, **kwargs):
        if schema is None:
            return INSTRUCTION
        return schema(**{
            name: [] if "list" in str(field.annotation).lower() else INSTRUCTION
            for name, field in schema.model_fields.items()
        })

    async def a_generate(self, prompt, schema=None, **kwargs):
        return self.generate(prompt, schema)


def app(prompt, golden=None):
    example = re.search(
        rf"^Input: {re.escape(golden.input)}\nOutput: (.*)$", prompt.text_template, re.M
    )
    return example.group(1) if example else "I do not know"


def goldens(first, count):
    return [
        Golden(input=f"What is the code of box {i}?", expected_output=f"code-{i * 7919 % 10007}")
        for i in range(first, first + count)
    ]


def accuracy(prompt, items):
    return sum(app(prompt, g) == g.expected_output for g in items) / len(items)


print("deepeval", deepeval.__version__)
start = Prompt(text_template=INSTRUCTION)
for count in (20, 50):
    train = goldens(100, count)
    optimizer = PromptOptimizer(
        model_callback=app,
        metrics=[ExactMatchMetric()],
        optimizer_model=Proposer(),
        algorithm=MIPROV2(random_state=0),
        async_config=AsyncConfig(run_async=False),
        display_config=DisplayConfig(show_indicator=False),
    )
    best = optimizer.optimize(prompt=start, goldens=train)
    report = optimizer.optimization_report
    scores = report.pareto_scores[report.best_id]
    print(
        f"{count} goldens: original prompt {accuracy(start, train):.2f}, "
        f"reported for the best prompt {sum(scores) / len(scores):.2f} "
        f"({best.text_template.count('Input: ')} examples in it), "
        f"best prompt on unseen goldens {accuracy(best, goldens(5000, count)):.2f}"
    )
