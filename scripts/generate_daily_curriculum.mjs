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

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...defaultData,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
      conversations: Array.isArray(parsed?.conversations) ? parsed.conversations : [],
      grammarLessons: Array.isArray(parsed?.grammarLessons) ? parsed.grammarLessons : [],
      vocabularyCards: Array.isArray(parsed?.vocabularyCards) ? parsed.vocabularyCards : [],
      dailyIdioms: Array.isArray(parsed?.dailyIdioms) ? parsed.dailyIdioms : [],
      businessEnglish: {
        scenarios: Array.isArray(parsed?.businessEnglish?.scenarios) ? parsed.businessEnglish.scenarios : [],
        vocabulary: Array.isArray(parsed?.businessEnglish?.vocabulary) ? parsed.businessEnglish.vocabulary : []
      },
      ielts: parsed?.ielts && typeof parsed.ielts === 'object' ? parsed.ielts : {}
    };
  } catch (err) {
    console.warn(`Could not parse ${filePath}, starting from default structure: ${err.message}`);
    return defaultData;
  }
}

function extractJsonObject(rawText) {
  if (typeof rawText !== 'string') {
    throw new Error('Gemini API response text was not a string.');
  }

  const unfenced = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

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

  const vocab = bundle.vocabularyCard;
  const grammar = bundle.grammarLesson;
  const biz = bundle.businessScenario;
  const conv = bundle.conversation;

  if (!vocab?.word || !vocab?.definition) {
    throw new Error('Generated vocabularyCard is missing word or definition.');
  }
  if (!grammar?.title || !Array.isArray(grammar?.quiz) || grammar.quiz.length === 0) {
    throw new Error('Generated grammarLesson is missing title or quiz.');
  }
  if (!biz?.title || !Array.isArray(biz?.dialogue) || biz.dialogue.length === 0) {
    throw new Error('Generated businessScenario is missing title or dialogue.');
  }
  if (!conv?.title || !Array.isArray(conv?.lines) || conv.lines.length === 0) {
    throw new Error('Generated conversation is missing title or lines.');
  }

  return {
    vocabularyCard: {
      id: vocab.id || `v_${dateTag}`,
      word: String(vocab.word),
      phonetic: String(vocab.phonetic || ''),
      pos: String(vocab.pos || 'Noun'),
      level: String(vocab.level || 'Intermediate'),
      definition: String(vocab.definition),
      synonyms: Array.isArray(vocab.synonyms) ? vocab.synonyms.slice(0, 4) : [],
      example: String(vocab.example || '')
    },
    grammarLesson: {
      id: grammar.id || `gram_${dateTag}`,
      level: String(grammar.level || 'Intermediate'),
      title: String(grammar.title),
      badge: String(grammar.badge || 'Grammar'),
      summary: String(grammar.summary || ''),
      rules: Array.isArray(grammar.rules) ? grammar.rules : [],
      quiz: grammar.quiz
    },
    businessScenario: {
      id: biz.id || `biz_${dateTag}`,
      title: String(biz.title),
      category: String(biz.category || 'Meetings'),
      level: String(biz.level || 'Intermediate'),
      context: String(biz.context || ''),
      phrases: Array.isArray(biz.phrases) ? biz.phrases : [],
      dialogue: biz.dialogue
    },
    conversation: {
      id: conv.id || `conv_${dateTag}`,
      title: String(conv.title),
      level: String(conv.level || 'Beginner – Intermediate'),
      setting: String(conv.setting || ''),
      keyPhrases: Array.isArray(conv.keyPhrases) ? conv.keyPhrases : [],
      lines: conv.lines
    }
  };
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
});
