FROM python:3.12-slim
WORKDIR /machine
COPY server.py foundry_core.py ./
COPY console/ ./console/
RUN mkdir -p /foundry/inbox /foundry/artifacts /foundry/quarantine /foundry/ledger
ENV PYTHONUNBUFFERED=1 FOUNDRY_ROOT=/foundry BUDGET_BYTES=700000000
EXPOSE 8080
CMD ["python", "server.py"]
