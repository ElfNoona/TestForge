const { Queue } = require('bullmq');
const IORedis = require('ioredis');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// Initialize Redis connection (required by BullMQ)
const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

// Initialize the real execution queue matching the worker's queue name
const executionQueue = new Queue('code-execution', { connection });

module.exports = {
  executionQueue,
  connection
};
