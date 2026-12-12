// Mocked queue.js for local testing without Docker/Redis
module.exports = {
  executionQueue: {
    add: async () => { console.log('Mock executionQueue.add called'); return { id: 'mock-job-id' }; }
  },
  connection: null
}
