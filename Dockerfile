FROM node:24-bookworm-slim AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY tsconfig*.json index.html admin.html vite.config.ts release-notes.json ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PARALLEL_DATA=/data PARALLEL_BIND=0.0.0.0
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && useradd --create-home --uid 10001 parallel \
    && install -d -m 700 -o parallel -g parallel /data
COPY --from=build /build/dist ./dist
COPY server/admin.py server/calendar_store.py server/duallog_sync_server.py ./server/
COPY LICENSE THIRD_PARTY_NOTICES.md ./
USER parallel
VOLUME /data
EXPOSE 8127
HEALTHCHECK --interval=30s --timeout=5s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8127/api/health', timeout=3)"]
CMD ["python", "server/duallog_sync_server.py"]
