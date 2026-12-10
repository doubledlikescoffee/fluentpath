import fs from 'node:fs';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const NEWS_API_KEY = process.env.NEWS_API_KEY || '';

if (!GEMINI_API_KEY) {
  throw new Error('Missing GEMINI_API_KEY secret in GitHub Actions environment.');
}

const ARTICLES_PATH = './articles.json';
const CATEGORIES = [
  'Environment',
  'Technology',
  'Culture & Food',
  'Global Business',
  'Science & Space',
  'Health & Wellness'
];

function formatDateLong(dateObj) {
  try {
    const validDate = dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
      ? dateObj
      : new Date();
    return validDate.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    });
  } catch (err) {
    return new Date().toISOString().slice(0, 10);
  }
}

function buildDailyId(dateObj) {
  try {
    const validDate = dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
      ? dateObj
      : new Date();
    return `news_${validDate.toISOString().slice(0, 10).replace(/-/g, '_')}`;
  } catch (err) {
    return `news_${Date.now()}`;
  }
}

async function fetchRealWorldHeadline(category) {
  if (!NEWS_API_KEY) return null;

  try {
    const queryMap = {
      'Environment': 'environment OR climate OR wildlife OR renewable energy',
      'Technology': 'technology OR science OR artificial intelligence',
      'Culture & Food': 'culture OR food OR culinary OR heritage',
      'Global Business': 'business OR economy OR workplace OR trade',
      'Science & Space': 'space OR astronomy OR scientific discovery',
      'Health & Wellness': 'health OR wellness OR medicine OR sleep'
    };
    const q = encodeURIComponent(queryMap[category] || category);
    const url = `https://newsapi.org/v2/top-headlines?language=en&pageSize=5&q=${q}&apiKey=${NEWS_API_KEY}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const article = Array.isArray(data.articles)
      ? data.articles.find(a => a.title && !a.title.includes('[Removed]'))
      : null;

    if (!article) return null;
    return {
      title: article.title,
      description: article.description || '',
      source: article.source?.name || ''
    };
  } catch (err) {
    console.warn('Could not fetch external news headline, falling back to topic prompt:', err.message);
    return null;
  }
}

function validateArticleSchema(article, expectedId, expectedCategory, expectedDate) {
  if (!article || typeof article !== 'object') {
    throw new Error('Generated article is not a valid JSON object.');
  }
  if (!article.headline || !article.summary) {
    throw new Error('Article is missing headline or summary.');
  }
  if (!article.levels || !article.levels['1'] || !article.levels['2'] || !article.levels['3']) {
    throw new Error('Article is missing one or more reading levels (1, 2, 3).');
  }
  for (const lvl of ['1', '2', '3']) {
    const paragraphs = article.levels[lvl].paragraphs;
    if (!Array.isArray(paragraphs) || paragraphs.length < 3) {
      throw new Error(`Level ${lvl} must contain at least 3 paragraphs.`);
    }
  }
  if (!Array.isArray(article.vocabulary) || article.vocabulary.length < 5) {
    throw new Error('Article must contain at least 5 vocabulary items.');
  }
  if (!Array.isArray(article.quiz) || article.quiz.length < 2) {
    throw new Error('Article must contain at least 2 quiz questions.');
  }
  if (
    !article.discussion ||
    !Array.isArray(article.discussion.normal) ||
    !Array.isArray(article.discussion.advanced)
  ) {
    throw new Error('Article must contain both normal and advanced discussion questions.');
  }

  return {
    ...article,
    id: expectedId,
    category: expectedCategory,
    date: expectedDate,
    readTime: article.readTime || '5 min read'
  };
}

async function generateArticleWithGemini(category, dateStr, articleId, recentHeadlines, realNews) {
  const newsContextBlock = realNews
    ? `Use this real-world news event as inspiration (rewrite originally for English learners):
Headline: "${realNews.title}"
Summary: "${realNews.description}"
Source: "${realNews.source}"`
    : `Invent a realistic, factual-style, uplifting real-world topic in the "${category}" category suitable for English learners.`;

  const prompt = `
You are an expert English curriculum writer creating a Daily News story for an English learning app called FluentPath.

Date: ${dateStr}
Category: ${category}
ID: ${articleId}
${newsContextBlock}

Avoid repeating these recent headlines:
${recentHeadlines.length > 0 ? recentHeadlines.join(' | ') : 'None'}

Return ONLY valid JSON (no markdown code fences, no extra commentary) matching this exact structure:
{
  "id": "${articleId}",
  "category": "${category}",
  "date": "${dateStr}",
  "readTime": "5 min read",
  "headline": "Engaging, natural English headline",
  "summary": "Clear 1-2 sentence overview of the story",
  "levels": {
    "1": {
      "label": "Level 1 • Beginner (A2)",
      "paragraphs": [
        "Paragraph 1 (simple, clear A2 English)",
        "Paragraph 2",
        "Paragraph 3",
        "Paragraph 4"
      ]
    },
    "2": {
      "label": "Level 2 • Intermediate (B1–B2)",
      "paragraphs": [
        "Paragraph 1 (natural B1-B2 English)",
        "Paragraph 2",
        "Paragraph 3",
        "Paragraph 4"
      ]
    },
    "3": {
      "label": "Level 3 • Advanced (C1)",
      "paragraphs": [
        "Paragraph 1 (nuanced, academic/editorial C1 English)",
        "Paragraph 2",
        "Paragraph 3",
        "Paragraph 4"
      ]
    }
  },
  "vocabulary": [
    {
      "word": "exact word appearing in the paragraphs",
      "base": "Base / Dictionary Form",
      "phonetic": "/IPA/",
      "pos": "Noun | Verb | Adjective | Adverb",
      "definition": "Clear definition matching how the word is used in the article",
      "definitions": [
        {
          "sense": "Sense in this article",
          "pos": "Noun | Verb | Adjective | Adverb",
          "definition": "Definition matching the article context",
          "example": "Example sentence matching this sense"
        }
      ],
      "contextQuote": "Exact sentence or clause from the article containing the word",
      "example": "Clear standalone example sentence"
    }
  ],
  "quiz": [
    {
      "question": "Comprehension question 1",
      "options": ["Option A", "Option B", "Option C"],
      "answer": 1,
      "explanation": "Brief explanation of why the correct option is right"
    },
    {
      "question": "Comprehension question 2",
      "options": ["Option A", "Option B", "Option C"],
      "answer": 0,
      "explanation": "Brief explanation of why the correct option is right"
    }
  ],
  "discussion": {
    "normal": [
      "Everyday conversation question 1",
      "Everyday conversation question 2",
      "Everyday conversation question 3",
      "Everyday conversation question 4",
      "Everyday conversation question 5"
    ],
    "advanced": [
      "Analytical discussion question 1",
      "Analytical discussion question 2",
      "Analytical discussion question 3",
      "Analytical discussion question 4",
      "Analytical discussion question 5"
    ]
  }
}

Important rules:
- Provide 8 vocabulary entries.
- For 2 or 3 vocabulary words that commonly have multiple meanings in English, include 2 or 3 distinct senses inside "definitions" (with "sense", "pos", "definition", and "example") while keeping the first sense aligned with the article's context.
- Every "word" in "vocabulary" should appear in the article paragraphs.
- "answer" in each quiz item must be an integer index (0, 1, or 2).
`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.7
        }
      })
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API request failed (${response.status}): ${errorBody}`);
  }

  const payload = await response.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned empty content.');
  }

  const cleanedJson = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleanedJson);
  return validateArticleSchema(parsed, articleId, category, dateStr);
}

async function run() {
  if (!fs.existsSync(ARTICLES_PATH)) {
    throw new Error(`${ARTICLES_PATH} not found in repository root.`);
  }

  const existingArticles = JSON.parse(fs.readFileSync(ARTICLES_PATH, 'utf8'));
  if (!Array.isArray(existingArticles)) {
    throw new Error(`${ARTICLES_PATH} must contain a JSON array.`);
  }

  const now = new Date();
  const dateStr = formatDateLong(now);
  const articleId = buildDailyId(now);
  const category = CATEGORIES[now.getUTCDate() % CATEGORIES.length];
  const recentHeadlines = existingArticles.slice(0, 15).map(a => a.headline).filter(Boolean);

  const realNews = await fetchRealWorldHeadline(category);
  const newArticle = await generateArticleWithGemini(
    category,
    dateStr,
    articleId,
    recentHeadlines,
    realNews
  );

  const withoutToday = existingArticles.filter(a => a.id !== newArticle.id);
  const updatedArticles = [newArticle, ...withoutToday];

  fs.writeFileSync(ARTICLES_PATH, JSON.stringify(updatedArticles, null, 2) + '\n', 'utf8');
  console.log(`Successfully generated and saved "${newArticle.headline}" (${newArticle.id}) to ${ARTICLES_PATH}.`);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
