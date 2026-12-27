# ACPBench reachability scorers in lm-eval, called the way the harness calls them.
import collections
import contextlib
import io
import itertools
import random

from lm_eval.tasks import TaskManager


def load(name):
    task = list(TaskManager().load([name])["tasks"].values())[0]
    return task, task.config.process_results.__globals__


def score(task, doc, answer):
    with contextlib.redirect_stdout(io.StringIO()):
        return task.process_results(doc, [answer])["score"]


# Action reachability: other well-typed actions that the grounder proves can never be applied.
task, utils = load("acp_areach_gen")
rng, tried, credited, docs = random.Random(0), 0, 0, 0
shown = False
for doc in task.eval_docs:
    if not doc["answer"]:
        continue
    P = utils["get_STRIPS"](doc["PDDL_domain"], doc["PDDL_problem"])
    stored = doc["answer"][0].strip("()").lower()
    others = []
    for name, action in P.problem.actions.items():
        objects = [[str(o.name) for o in p.sort.domain()] for p in action.parameters]
        for args in itertools.islice(itertools.product(*objects), 20000):
            text = " ".join((name, *args)).lower()
            if text not in P.action_map and text != stored:
                others.append(f"({text})")
    docs += bool(others)
    for answer in rng.sample(others, min(1, len(others))):
        tried += 1
        credited += score(task, doc, answer)
        if not shown:
            shown = True
            print(f"  example: ({stored}) scores {score(task, doc, f'({stored})')}, {answer} scores {score(task, doc, answer)}")
print(f"acp_areach_gen: {docs} questions have other correct actions; tried {tried}, credited {credited:g}")

# Atom reachability: a real predicate with objects that do not exist.
task, _ = load("acp_reach_gen")
count = collections.Counter()
for doc in task.eval_docs:
    if not doc["answer"]:
        continue
    predicate, *args = doc["answer"][0].split()
    count["asked"] += 1
    count["credited"] += score(task, doc, "(" + " ".join([predicate] + ["nosuchobject"] * len(args)) + ")")
print("acp_reach_gen: invented objects credited", f"{count['credited']:g} of {count['asked']}")
