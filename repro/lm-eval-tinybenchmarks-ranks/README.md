# lm-eval: tinyBenchmarks scores depend on the number of processes

`repro.py` runs `tinyArc`, `tinyHellaswag` and `tinyMMLU` through `simple_evaluate` in 1, 2 and 4 `torch.distributed` processes (gloo, CPU). A stub model gives the same answers every time.

```
pip install lm_eval torch git+https://github.com/felipemaiapolo/tinyBenchmarks
python repro.py
```

The plain accuracy stays the same, the reported score does not. The optional argument is the seed that picks which questions the stub gets right.
