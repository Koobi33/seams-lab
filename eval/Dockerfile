FROM node:24-bookworm-slim
WORKDIR /lab
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY agent ./agent
COPY sandbox ./sandbox
CMD ["tail", "-f", "/dev/null"]
