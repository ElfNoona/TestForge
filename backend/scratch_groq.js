require('dotenv').config({ path: '../.env' });
const Groq = require('groq-sdk');

async function testGroq() {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  try {
    const models = await groq.models.list();
    console.log(JSON.stringify(models.data.map(m => m.id), null, 2));
  } catch (err) {
    console.error(err);
  }
}

testGroq().catch(console.error);
