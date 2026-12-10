import fs from 'node:fs';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY secret in GitHub Actions environment.');
}

const CURRICULUM_PATH = './curriculum.json';
const MODEL = 'gemini-3.5-flash-lite';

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
    if (!parsed || typeof parsed !== 'object') {
      return defaultData;
    }
    return {
      ...defaultData,
      ...parsed,
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      grammarLessons: Array.isArray(parsed.grammarLessons) ? parsed.grammarLessons : [],
      vocabularyCards: Array.isArray(parsed.vocabularyCards) ? parsed.vocabularyCards : [],
      dailyIdioms: Array.isArray(parsed.dailyIdioms) ? parsed.dailyIdioms : [],
      businessEnglish: {
        scenarios: Array.isArray(parsed.businessEnglish?.scenarios) ? parsed.businessEnglish.scenarios : [],
        vocabulary: Array.isArray(parsed.businessEnglish?.vocabulary) ? parsed.businessEnglish.vocabulary : []
      },
      ielts: parsed.ielts && typeof parsed.ielts === 'object' ? parsed.ielts : {}
    };
  } catch (err) {
    throw new Error(`Failed to parse ${filePath}: ${err.message}`);
  }
}

function validateGeneratedBundle(bundle, dateTag) {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('Generated curriculum bundle is not a valid object.');
  }

  const { vocabularyCard, grammarLesson, businessScenario, conversation } = bundle;

  if (!vocabularyCard || !vocabularyCard.word || !vocabularyCard.definition) {
    throw new Error('Missing valid vocabularyCard fields.');
  }
  if (!grammarLesson || !grammarLesson.title || !Array.isArray(grammarLesson.quiz) || grammarLesson.quiz.length === 0) {
    throw new Error('Missing valid grammarLesson fields or quiz.');
  }
  if (!businessScenario || !businessScenario.title || !businessScenario.context) {
    throw new Error('Missing valid businessScenario fields.');
  }
  if (!conversation || !conversation.title || !Array.isArray(conversation.lines) || conversation.lines.length < 2) {
    throw new Error('Missing valid conversation fields or lines.');
  }

  return {
    vocabularyCard: {
      id: vocabularyCard.id || `v_${dateTag}`,
      word: String(vocabularyCard.word).trim(),
      phonetic: String(vocabularyCard.phonetic || '').trim(),
      pos: String(vocabularyCard.pos || 'Vocabulary').trim(),
      level: String(vocabularyCard.level || 'Intermediate').trim(),
      definition: String(vocabularyCard.definition).trim(),
      synonyms: Array.isArray(vocabularyCard.synonyms) ? vocabularyCard.synonyms : [],
      example: String(vocabularyCard.example || '').trim()
    },
    grammarLesson: {
      id: grammarLesson.id || `gram_${dateTag}`,
      level: String(grammarLesson.level || 'Intermediate').trim(),
      title: String(grammarLesson.title).trim(),
      badge: String(grammarLesson.badge || 'Grammar').trim(),
      summary: String(grammarLesson.summary || '').trim(),
      rules: Array.isArray(grammarLesson.rules) ? grammarLesson.rules : [],
      quiz: grammarLesson.quiz.map(q => ({
        question: String(q.question || '').trim(),
        options: Array.isArray(q.options) ? q.options : [],
        answer: Number.isInteger(q.answer) ? q.answer : 0,
        explanation: String(q.explanation || '').trim()
      }))
    },
    businessScenario: {
      id: businessScenario.id || `biz_${dateTag}`,
      title: String(businessScenario.title).trim(),
      category: String(businessScenario.category || 'Workplace').trim(),
      level: String(businessScenario.level || 'Intermediate').trim(),
      context: String(businessScenario.context).trim(),
      phrases: Array.isArray(businessScenario.phrases) ? businessScenario.phrases : [],
      dialogue: Array.isArray(businessScenario.dialogue) ? businessScenario.dialogue : []
    },
    conversation: {
      id: conversation.id || `conv_${dateTag}`,
      title: String(conversation.title).trim(),
      level: String(conversation.level || 'Beginner – Intermediate').trim(),
      setting: String(conversation.setting || '').trim(),
      keyPhrases: Array.isArray(conversation.keyPhrases) ? conversation.keyPhrases : [],
      lines: conversation.lines.map(line => ({
        speaker: line.speaker === 'B' ? 'B' : 'A',
        role: String(line.role || (line.speaker === 'B' ? 'You' : 'Partner')).trim(),
        text: String(line.text || '').trim()
      }))
    }
  };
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

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.75
        }
      })
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API request failed (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned empty curriculum content.');
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  return validateGeneratedBundle(parsed, dateTag);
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
