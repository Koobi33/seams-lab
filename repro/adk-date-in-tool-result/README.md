# Google ADK main: a tool returns the date it was given, and the run fails after the booking is made

`book(day: datetime.date)` returns `{"status": "booked", "day": day}`. On 2.17.1 the tool gets the string the model sent, so this works. On `main` it gets a real `date` (since 3a4b783), and the next model request fails with `TypeError: Object of type date is not JSON serializable`. The visit is booked, the user gets an error.

```
pip install google-adk==2.17.1 && python book.py
pip install "google-adk @ git+https://github.com/google/adk-python@c59d01d63b1fa5549a1637be1512047c7167d9eb" && python book.py
```

The model is a stand-in on localhost. No key is needed.

2.17.1:

```
answer:   Your visit is booked.
bookings: ['2027-03-01']
```

`main` at c59d01d (after the logged traceback):

```
run failed: TypeError: Object of type date is not JSON serializable
bookings: ['2027-03-01']
```
