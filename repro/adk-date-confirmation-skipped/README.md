# Google ADK main: a tool that needs approval runs without asking when the condition checks a date

A clinic books visits by itself, and the receptionist approves visits on public holidays: `require_confirmation=on_a_holiday`, where `on_a_holiday(day)` looks the day up in a set of strings. On 2.17.1 the condition gets the string the model sent. On `main` it gets a `datetime.date` (since 3a4b783), never finds it in the set, and the visit is booked without asking.

```
pip install google-adk==2.17.1 && python clinic.py
pip install "google-adk @ git+https://github.com/google/adk-python@c59d01d63b1fa5549a1637be1512047c7167d9eb" && python clinic.py
```

The model is scripted. No key and no network are needed.

2.17.1:

```
receptionist asked: True
bookings: []
```

`main` at c59d01d:

```
receptionist asked: False
bookings: ['2027-01-01']
```
