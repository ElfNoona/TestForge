require('dotenv').config({ path: '../.env' });
const fs = require('fs');
const pdfParse = require('pdf-parse');
const path = require('path');
const { parseQuestionsWithAI } = require('../backend/src/services/aiParser');

async function main() {
  try {
    console.log("Reading PDF...");
    const pdfPath = path.join(__dirname, '../Basic Exams.pdf');
    const dataBuffer = fs.readFileSync(pdfPath);
    const data = await pdfParse(dataBuffer);
    
    console.log("PDF parsed. Extracted " + data.text.length + " characters.");
    console.log("Sending to Gemini API...");
    
    const questions = await parseQuestionsWithAI(data.text);
    
    console.log("\n=== FINAL JSON OUTPUT ===\n");
    console.log(JSON.stringify(questions, null, 2));
    console.log("\n=========================\n");
  } catch (error) {
    console.error("Error:", error);
  }
}

main();
