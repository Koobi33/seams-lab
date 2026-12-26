"""The same answers, scored by lm-eval's tinyBenchmarks tasks from 1, 2 and 4 processes.

A stub model answers about 60% of the questions correctly, chosen by a hash of the
document, so every run gives exactly the same answers. Only the process count changes.
"""

import hashlib
import json
import logging
import os
import sys
import tempfile

import torch
import torch.distributed as dist
import torch.multiprocessing as mp

TASKS = ["tinyArc", "tinyHellaswag", "tinyMMLU"]


def gold(doc):
    if "answerKey" in doc:
        return doc["choices"]["label"].index(doc["answerKey"])
    return int(doc["label"] if "label" in doc else doc["answer"])


def answers_correctly(doc, seed):
    key = json.dumps({k: doc[k] for k in sorted(doc)}, default=str) + str(seed)
    return int(hashlib.md5(key.encode()).hexdigest(), 16) % 100 < 60


def run(rank, world_size, port, seed, out):
    from lm_eval import simple_evaluate
    from lm_eval.api.model import LM

    logging.disable(logging.CRITICAL)
    if world_size > 1:
        dist.init_process_group(
            "gloo", init_method=f"tcp://127.0.0.1:{port}", rank=rank, world_size=world_size
        )

    class Stub(LM):
        def __init__(self):
            super().__init__()
            self._rank, self._world_size, self._device = rank, world_size, "cpu"

        def loglikelihood(self, requests, **kwargs):
            responses = []
            for request in requests:
                right = gold(request.doc)
                wrong = 1 if right == 0 else 0
                pick = right if answers_correctly(request.doc, seed) else wrong
                responses.append((-0.001 if request.idx == pick else -5000.0, False))
            return responses

        def loglikelihood_rolling(self, requests, **kwargs):
            raise NotImplementedError

        def generate_until(self, requests, **kwargs):
            raise NotImplementedError

        # The three methods below do what HFLM's do.
        def all_gather(self, tensor):
            parts = [torch.zeros_like(tensor) for _ in range(world_size)]
            dist.all_gather(parts, tensor)
            return torch.stack(parts)

        def gather_object(self, obj, dst=0):
            if world_size <= 1:
                return [obj]
            result = [None] * world_size if rank == dst else None
            dist.gather_object(obj=obj, object_gather_list=result, dst=dst)
            return result

        def barrier(self):
            if world_size > 1:
                dist.barrier()

    results = simple_evaluate(
        Stub(), tasks=TASKS, num_fewshot=0, bootstrap_iters=0, log_samples=True
    )
    if rank == 0:
        row = {}
        for task in TASKS:
            samples = results["samples"][task]
            accuracy = sum(s["acc_norm"] for s in samples) / len(samples)
            row[task] = (float(results["results"][task]["acc_norm,none"]), accuracy)
        with open(out, "w") as f:
            json.dump(row, f)


if __name__ == "__main__":
    seed = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    out = os.path.join(tempfile.mkdtemp(), "out.json")
    print(f"{'processes':10}" + "".join(f"{t + ' score (plain acc)':>34}" for t in TASKS))
    for i, world_size in enumerate((1, 2, 4)):
        if world_size == 1:
            run(0, 1, 0, seed, out)
        else:
            mp.spawn(run, args=(world_size, 29500 + i, seed, out), nprocs=world_size)
        with open(out) as f:
            row = json.load(f)
        print(
            f"{world_size:<10}"
            + "".join(f"{row[t][0]:>25.4f} ({row[t][1]:.2f}) " for t in TASKS),
            flush=True,
        )
