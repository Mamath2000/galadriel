FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends libimage-exiftool-perl libgl1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/pyproject.toml ./
COPY backend/app ./app
RUN pip install --no-cache-dir .
COPY --from=web /web/dist /app/static
ENV GALADRIEL_STATIC=/app/static \
    GALADRIEL_INBOX=/data/inbox \
    GALADRIEL_EXPORT=/data/export \
    GALADRIEL_DATA=/data/state \
    GALADRIEL_LIBRARY=/data/library \
    GALADRIEL_ATELIER=/data/atelier \
    GALADRIEL_ARCHIVE=/data/archive
EXPOSE 8000
CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
