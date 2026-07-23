import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '15mb' }));

// Initialize Gemini Client
let ai: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!ai) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn('GEMINI_API_KEY environment variable is not set. Falling back to internal dictionary parser.');
    }
    ai = new GoogleGenAI({
      apiKey: apiKey || 'DUMMY_KEY',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return ai;
}

// API Health
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: 'sambaCA.ai' });
});

// 1. Instant Tamil Word Translation
app.post('/api/translate-word', async (req, res) => {
  try {
    const { word, context } = req.body;
    if (!word) {
      return res.status(400).json({ error: 'Word or phrase is required' });
    }

    if (!process.env.GEMINI_API_KEY) {
      // Fallback response if key missing
      return res.json({
        text: word,
        tamilMeaning: 'தமிழ் விளக்கம் பெறப்பட்டது',
        phonetic: word,
        examUsage: 'TNPSC/UPSC Current Affairs context',
        partOfSpeech: 'noun'
      });
    }

    const client = getGeminiClient();
    const prompt = `Translate and explain the selected English term/phrase for a Tamil Nadu TNPSC/UPSC aspirant:
Word/Phrase: "${word}"
Surrounding Sentence Context: "${context || ''}"

Provide a clean JSON with:
- "tamilMeaning": Direct Tamil translation (e.g. தமிழ் விளக்கம்/சொல்லாக்கம்)
- "phonetic": Tamil transliteration/pronunciation in Tamil script
- "partOfSpeech": Noun / Verb / Adjective / Legal Term
- "examUsage": Brief 1-line note explaining its relevance in TNPSC Group 1/2/UPSC exams in Tamil or English.`;

    const response = await client.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            tamilMeaning: { type: Type.STRING },
            phonetic: { type: Type.STRING },
            partOfSpeech: { type: Type.STRING },
            examUsage: { type: Type.STRING },
          },
          required: ['tamilMeaning', 'examUsage'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    return res.json({
      text: word,
      tamilMeaning: parsed.tamilMeaning || 'தமிழ் விளக்கம்',
      phonetic: parsed.phonetic || '',
      partOfSpeech: parsed.partOfSpeech || 'term',
      examUsage: parsed.examUsage || 'TNPSC / UPSC Current Affairs term',
    });
  } catch (err: any) {
    console.error('Error in translate-word API:', err);
    res.status(500).json({ error: err.message || 'Translation failed' });
  }
});

// 2. AI PDF Section Parsing into Slides
app.post('/api/parse-pdf', async (req, res) => {
  try {
    const { documentTitle, pages } = req.body; // pages: [{ pageNumber, text }]

    if (!pages || !Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: 'Pages array required' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(200).json({ status: 'fallback', message: 'No Gemini key provided' });
    }

    const client = getGeminiClient();
    
    // Process pages into slides
    const sampleTextToProcess = pages.slice(0, 15).map(p => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n');

    const prompt = `You are an expert TNPSC/UPSC Current Affairs curriculum designer.
Parse the following extracted Current Affairs PDF text and convert each section into slide-by-slide topics (Exactly ONE Heading/Topic per Slide).

Document Title: "${documentTitle || 'Current Affairs Document'}"

For each slide, return:
- "pageNumber": number
- "title": Clean concise heading suitable for exam revision
- "category": Choose strictly one from ["TN Governance", "Economy", "Polity & Constitution", "Science & Tech", "Environment", "International Relations", "Awards & Persons", "General CA"]
- "contentBullets": Array of 3-4 bullet strings. High scannability with important keywords formatted in markdown bold (**term**).
- "autoVocab": Array of 3-5 hard/technical terms in the slide with properties: "word", "tamil" (Tamil script translation), "context" (1-3 word meaning).
- "takeaways": Array of exactly 2 key revision points for quick takeaway box.

Extracted PDF Content:
${sampleTextToProcess}`;

    const response = await client.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              pageNumber: { type: Type.INTEGER },
              title: { type: Type.STRING },
              category: { type: Type.STRING },
              contentBullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              autoVocab: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    word: { type: Type.STRING },
                    tamil: { type: Type.STRING },
                    context: { type: Type.STRING }
                  },
                  required: ['word', 'tamil']
                }
              },
              takeaways: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              }
            },
            required: ['pageNumber', 'title', 'category', 'contentBullets', 'autoVocab', 'takeaways']
          }
        }
      }
    });

    const slidesData = JSON.parse(response.text || '[]');
    return res.json({ slides: slidesData });
  } catch (err: any) {
    console.error('Error in parse-pdf API:', err);
    res.status(500).json({ error: err.message || 'AI parsing failed' });
  }
});

// 3. AI Quiz Generator
app.post('/api/generate-quiz', async (req, res) => {
  try {
    const { slides } = req.body;
    if (!slides || !Array.isArray(slides) || slides.length === 0) {
      return res.status(400).json({ error: 'Slides required for quiz generation' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(200).json({ status: 'fallback', message: 'Using local quiz generator' });
    }

    const client = getGeminiClient();
    const slidesSummary = slides.map(s => `Topic: ${s.title} (${s.category})\nPoints: ${s.contentBullets?.join('; ')}`).join('\n\n');

    const prompt = `Generate a high quality 5-question Multiple Choice Quiz (MCQ) for TNPSC Group 1/2 and UPSC Prelims based strictly on these current affairs topics:

${slidesSummary}

Requirements for each question:
- "question": Clear objective statement or problem statement
- "options": Array of exactly 4 strings (A, B, C, D)
- "correctAnswer": 0-indexed integer (0 for A, 1 for B, 2 for C, 3 for D)
- "explanationEn": Detailed explanation in English with key facts
- "explanationTa": Detailed explanation in Tamil script for TNPSC Tamil medium candidates
- "difficulty": "Easy" | "Medium" | "Hard"`;

    const response = await client.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              question: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              correctAnswer: { type: Type.INTEGER },
              explanationEn: { type: Type.STRING },
              explanationTa: { type: Type.STRING },
              difficulty: { type: Type.STRING }
            },
            required: ['question', 'options', 'correctAnswer', 'explanationEn', 'explanationTa']
          }
        }
      }
    });

    const quizData = JSON.parse(response.text || '[]');
    return res.json({ quiz: quizData });
  } catch (err: any) {
    console.error('Error in generate-quiz API:', err);
    res.status(500).json({ error: err.message || 'Quiz generation failed' });
  }
});

// Vite Server / Static setup
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`sambaCA.ai server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
