import fs from 'node:fs';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY secret in GitHub Actions environment.');
}

const CURRICULUM_PATH = './curriculum.json';
const MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash'];

function safeLoadCurriculum(filePath) {
  const defaultData = {
    conversations: [],
    grammarLessons: [],
    vocabularyCards: [],
    dailyIdioms: [],
    businessEnglish: {
      scenarios: [],
      vocabulary: []
    },
    ielts: {}
  };

  if (!fs.existsSync(filePath)) {
    return defaultData;
  }

function extractJsonObject(rawText) {
  if (typeof rawText !== 'string') {
    throw new Error('Gemini API response text was not a string.');
  }

  // Remove optional ```json ... ``` fences if present
  const unfenced = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Extract outermost JSON object in case surrounding prose appeared
  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  const candidate = firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace
    ? unfenced.slice(firstBrace, lastBrace + 1)
    : unfenced;

  try {
    return JSON.parse(candidate);
  } catch (err) {
    throw new Error(`Invalid JSON from Gemini model: ${err.message}`);
  }
}

function validateGeneratedBundle(bundle, dateTag) {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('Generated curriculum bundle is not a valid object.');
  }

async function callGeminiForBundle(modelName, prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.75
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Model ${modelName} failed (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error(`Model ${modelName} returned empty curriculum content.`);
  }

  return extractJsonObject(rawText);
}

async function generateDailyCurriculumBundle(dateStr, dateTag, existingSummary) {
  const prompt = `
You are an expert English curriculum designer creating daily study items for FluentPath on ${dateStr}.
Create ONE fresh item in each of these 4 categories, avoiding repeats of existing items:
Existing words/titles to avoid repeating: ${existingSummary}

Return ONLY valid JSON (no markdown code fences) matching this exact structure:
{
  "vocabularyCard": {
    "id": "v_${dateTag}",
    "word": "Clear useful English word",
    "phonetic": "/IPA/",
    "pos": "Adjective | Verb | Noun",
    "level": "Beginner | Intermediate | Advanced",
    "definition": "Clear, concise definition",
    "synonyms": ["synonym1", "synonym2", "synonym3"],
    "example": "Natural example sentence"
  },
  "grammarLesson": {
    "id": "gram_${dateTag}",
    "level": "Beginner | Intermediate",
    "title": "Concise grammar rule title",
    "badge": "Topic tag (e.g., Conditionals, Articles, Phrasal Verbs)",
    "summary": "Clear 1-2 sentence explanation of the rule",
    "rules": [
      {
        "label": "Rule name",
        "formula": "Simple pattern or structure",
        "example": "Clear example sentence"
      }
    ],
    "quiz": [
      {
        "question": "Fill-in-the-blank or multiple-choice grammar question using ________",
        "options": ["Option A", "Option B", "Option C"],
        "answer": 0,
        "explanation": "Short explanation of why the answer is correct"
      }
    ]
  },
  "businessScenario": {
    "id": "biz_${dateTag}",
    "title": "Practical workplace scenario title",
    "category": "Meetings | Negotiations | Emails | Leadership",
    "level": "Intermediate",
    "context": "Brief workplace situation description",
    "phrases": [
      {
        "phrase": "Useful workplace expression",
        "usage": "When to use it",
        "example": "Example sentence in a work setting"
      }
    ],
    "dialogue": [
      { "speaker": "A", "role": "Colleague", "text": "Short realistic workplace line" },
      { "speaker": "B", "role": "You", "text": "Natural response" }
    ]
  },
  "conversation": {
    "id": "conv_${dateTag}",
    "title": "Everyday real-life conversation title",
    "level": "Beginner – Intermediate",
    "setting": "Where and when the dialogue takes place",
    "keyPhrases": ["phrase 1", "phrase 2", "phrase 3"],
    "lines": [
      { "speaker": "A", "role": "Speaker A role", "text": "Opening line" },
      { "speaker": "B", "role": "You", "text": "Reply line" },
      { "speaker": "A", "role": "Speaker A role", "text": "Follow-up line" },
      { "speaker": "B", "role": "You", "text": "Closing or next-step reply" }
    ]
  }
}
`;

  let lastError = null;
  for (const modelName of MODELS) {
    try {
      const parsed = await callGeminiForBundle(modelName, prompt);
      return validateGeneratedBundle(parsed, dateTag);
    } catch (err) {
      lastError = err;
      console.warn(`Attempt with ${modelName} failed: ${err.message}`);
    }
  }

  throw new Error(`All Gemini model attempts failed. Last error: ${lastError?.message || 'Unknown error'}`);
}

function upsertById(list, newItem) {
  const withoutDuplicate = list.filter(item => item && item.id !== newItem.id);
  return [newItem, ...withoutDuplicate];
}

async function run() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
  const dateTag = now.toISOString().slice(0, 10).replace(/-/g, '_');

  const curriculum = safeLoadCurriculum(CURRICULUM_PATH);

  const existingSummary = [
    ...curriculum.vocabularyCards.slice(0, 8).map(v => v.word),
    ...curriculum.grammarLessons.slice(0, 8).map(g => g.title),
    ...curriculum.businessEnglish.scenarios.slice(0, 8).map(s => s.title),
    ...curriculum.conversations.slice(0, 8).map(c => c.title)
  ].filter(Boolean).join('; ') || 'None';

  const bundle = await generateDailyCurriculumBundle(dateStr, dateTag, existingSummary);

  const updatedCurriculum = {
    ...curriculum,
    vocabularyCards: upsertById(curriculum.vocabularyCards, bundle.vocabularyCard),
    grammarLessons: upsertById(curriculum.grammarLessons, bundle.grammarLesson),
    businessEnglish: {
      ...curriculum.businessEnglish,
      scenarios: upsertById(curriculum.businessEnglish.scenarios, bundle.businessScenario)
    },
    conversations: upsertById(curriculum.conversations, bundle.conversation)
  };

  fs.writeFileSync(CURRICULUM_PATH, JSON.stringify(updatedCurriculum, null, 2) + '\n', 'utf8');
  console.log(
    `Updated ${CURRICULUM_PATH} (${dateTag}): word="${bundle.vocabularyCard.word}", grammar="${bundle.grammarLesson.title}", business="${bundle.businessScenario.title}", conversation="${bundle.conversation.title}".`
  );
}

run().catch(err => {
  console.error(err);
  process.exit(1);
}
