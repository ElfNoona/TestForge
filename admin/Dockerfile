FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
# CLI tool, keep alive if needed for debugging or just run once
# We'll use tail -f /dev/null as entrypoint so docker-compose run admin <args> works seamlessly
CMD ["tail", "-f", "/dev/null"]
