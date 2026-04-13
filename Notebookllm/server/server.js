import express from 'express';
import cors from 'cors';
import multer from 'multer';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

dotenv.config();

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

const upload = multer({ dest: 'uploads/' });

// Initialize Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || 'dummy_key_replace_me',
});

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const filePath = req.file.path;
    let fileText = '';

    if (req.file.mimetype === 'application/pdf') {
      const dataBuffer = fs.readFileSync(filePath);
      const data = await pdfParse(dataBuffer);
      fileText = data.text;
    } else {
      fileText = fs.readFileSync(filePath, 'utf8');
    }

    // Clean up uploaded file
    fs.unlinkSync(filePath);

    res.json({
      message: 'File processed successfully',
      length: fileText.length,
      content: fileText,
    });
  } catch (error) {
    console.error('Upload Error:', error);
    res.status(500).json({ error: 'Failed to process file' });
  }
});

app.post('/api/ask', async (req, res) => {
  const { question, noteContent, personalization } = req.body;

  if (!question) {
    return res.status(400).json({ error: 'Question is required' });
  }

  if (!noteContent?.trim()) {
    return res.status(400).json({ error: 'Please upload some notes first' });
  }

  const answerMode = personalization?.answerMode || 'detailed';
  const readingSpeed = personalization?.readingSpeed || 'medium';
  const weakTopics = Array.isArray(personalization?.weakTopics) ? personalization.weakTopics : [];
  const favoriteQuestionPattern = personalization?.favoriteQuestionPattern || 'other';

  const answerStyleInstruction =
    answerMode === 'short'
      ? 'Keep the answer concise, revision-friendly, and focused on the most important points only.'
      : answerMode === 'example-based'
        ? 'Explain using simple examples and mini-scenarios whenever possible.'
        : 'Give a complete, well-structured explanation with enough detail to help the learner study.';

  const readingSpeedInstruction =
    readingSpeed === 'slow'
      ? 'Use shorter sentences, simpler wording, and extra clarity between points.'
      : readingSpeed === 'fast'
        ? 'Keep the pace brisk and avoid over-explaining obvious transitions.'
        : 'Balance clarity and detail with moderate pacing.';

  try {
    const promptText = `You are an AI assistant for answering questions based ONLY on the provided context.
If the answer is not in the context, say "I cannot answer this based on the provided notes."
Format every answer in clean Markdown for studying:
- Start with a short bold heading.
- Use short paragraphs.
- Use bullet points for lists or key takeaways.
- Highlight important terms in bold.
- Keep the answer clear and easy to revise from.
Adapt your teaching style using this learner memory:
- Preferred answer mode: ${answerMode}
- Reading speed: ${readingSpeed}
- Common question pattern: ${favoriteQuestionPattern}
- Weak topics to support: ${weakTopics.length > 0 ? weakTopics.join(', ') : 'none yet'}
- ${answerStyleInstruction}
- ${readingSpeedInstruction}

Question: ${question}`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `${promptText}

Here are my notes:

${noteContent}`,
    });

    res.json({ answer: response.text });
  } catch (error) {
    console.error('LLM Error:', error);
    res.status(500).json({ error: 'Failed to generate answer' });
  }
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
