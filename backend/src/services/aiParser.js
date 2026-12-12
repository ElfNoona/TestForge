const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai');

async function parseQuestionsWithAI(extractedText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY in environment variables.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  
  // Use gemini-flash-latest to automatically use the best available stable model
  const model = genAI.getGenerativeModel({ 
    model: 'gemini-flash-latest',
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.ARRAY,
        description: "An array of questions extracted from the document.",
        items: {
          type: SchemaType.OBJECT,
          properties: {
            type: {
              type: SchemaType.STRING,
              description: "Must be exactly one of: 'mcq', 'output-prediction', 'coding', 'debug', or 'subjective'",
            },
            prompt: {
              type: SchemaType.STRING,
              description: "The full question text or prompt. Include code snippets in markdown if present.",
            },
            marks: {
              type: SchemaType.NUMBER,
              description: "The number of marks/points for the question. Default to 1 if not specified.",
            },
            options: {
              type: SchemaType.ARRAY,
              description: "For 'mcq' type only: array of possible answer strings.",
              items: { type: SchemaType.STRING },
            },
            correct_answer: {
              type: SchemaType.STRING,
              description: "The correct answer (required for 'mcq' and 'output-prediction').",
            },
            starter_code: {
              type: SchemaType.STRING,
              description: "For 'coding' or 'debug' types: any starter code provided.",
            },
            evaluation: {
              type: SchemaType.OBJECT,
              description: "Required for 'coding' and 'debug'. Must contain language and evaluation_config_id.",
              properties: {
                language: { type: SchemaType.STRING, description: "e.g., 'dart', 'python', 'javascript'" },
                evaluation_type: { type: SchemaType.STRING, description: "usually 'compiler_tests'" },
                evaluation_config_id: { type: SchemaType.STRING, description: "e.g. 'eval_unknown_v1'" }
              },
              required: ["language", "evaluation_type", "evaluation_config_id"]
            }
          },
          required: ["type", "prompt", "marks"],
        },
      }
    }
  });

  const prompt = `You are an expert exam parser. 
Extract ALL questions from the provided document text and convert them into a JSON array of objects following the strict schema.
Document Text:
${extractedText}`;

  const result = await model.generateContent(prompt);
  const responseText = result.response.text();
  
  try {
    const questions = JSON.parse(responseText);
    return questions;
  } catch (error) {
    throw new Error('AI returned invalid JSON');
  }
}

module.exports = {
  parseQuestionsWithAI
};
