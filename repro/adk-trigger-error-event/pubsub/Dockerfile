FROM python:3.13-slim
RUN python -m venv /release && /release/bin/pip install -q google-adk==2.17.1
RUN python -m venv /pr && /pr/bin/pip install -q https://github.com/Koobi33/adk-python/archive/14f05235a1f9cb65dea485b386ef275a1b517ef7.zip
COPY app.py /app.py
CMD exec /$ADK/bin/python /app.py
