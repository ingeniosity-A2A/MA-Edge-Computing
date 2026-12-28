FROM python:3.12-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY status_api.py /app/status_api.py
USER root
EXPOSE 8765
CMD ["python", "/app/status_api.py"]
