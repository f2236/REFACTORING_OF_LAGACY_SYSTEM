FROM node:22-alpine

WORKDIR /app

# Install mysql client tools for database operations
RUN apk add --no-cache mysql-client

# Copy package files
COPY package.json package-lock.json* ./

# Install dependencies
RUN npm install

# Copy application files
COPY . .

# Generate Prisma Client
RUN npx prisma generate

# Expose port if needed
EXPOSE 3000

# Default command
CMD ["node", "migration_etl.js"]
