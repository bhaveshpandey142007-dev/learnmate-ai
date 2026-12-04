require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const { readDb, updateDb } = require("./store");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..")));

function buildFallbackPlan(topic, level, totalMinutes) {
  const templates = [
    [
      "Understand the basics",
      `Learn key terminology and core ideas in ${topic}.`,
    ],
    [
      "Explore core concepts",
      `Study the main building blocks of ${topic} with examples.`,
    ],
    ["See it in practice", `Walk through a small practical ${topic} scenario.`],
    [
      "Practise and revise",
      `Check your recall and review weak spots in ${topic}.`,
    ],
  ];

  const count = totalMinutes <= 15 ? 2 : totalMinutes <= 30 ? 3 : 4;
  const each = Math.max(1, Math.floor(totalMinutes / count));
  const slug = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  const lessons = templates.slice(0, count).map((item, i) => ({
    id: `${slug}-${level.toLowerCase()}-${i}`,
    title: item[0],
    description: item[1],
    minutes:
      i === count - 1 ? Math.max(1, totalMinutes - each * (count - 1)) : each,
  }));

  const quiz = [
    {
      q: `When starting ${topic} at a ${level.toLowerCase()} level, what is the best first step?`,
      options: [
        `Understand core concepts and terminology in ${topic}`,
        "Memorize edge cases before learning fundamentals",
        "Skip practice and move to unrelated topics",
      ],
      answer: 0,
      why: `Grasping core ${topic} concepts first gives you a strong foundation for hands-on practice.`,
    },
    {
      q: "What should you do when you get a question wrong?",
      options: [
        "Stop learning",
        "Review the related concept and try again",
        "Skip every future lesson",
      ],
      answer: 1,
      why: "Reviewing mistakes pinpoints knowledge gaps and strengthens long-term retention.",
    },
    {
      q: "Which approach supports personalized learning?",
      options: [
        "Same pace for every student",
        "Adapting practice to a learner's progress",
        "Never checking understanding",
      ],
      answer: 1,
      why: "Adjusting lessons and checks to your pace and time makes study sessions more effective.",
    },
  ];

  return { lessons, quiz };
}

async function generatePlanWithGemini(topic, level, minutes) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const prompt = `Create a concise study plan for learning "${topic}" (${level} level, ${minutes} total minutes).
Return ONLY valid JSON matching this exact shape:
{
  "lessons": [
    { "id": "unique-id", "title": "short title", "description": "1-sentence summary", "minutes": 10 }
  ],
  "quiz": [
    {
      "q": "question text",
      "options": ["opt A", "opt B", "opt C"],
      "answer": 0,
      "why": "brief explanation"
    }
  ]
}
Include 2 to 4 lessons whose minutes sum to ${minutes}, and 3 multiple-choice questions.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json" },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini API error: ${res.status}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;

  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed.lessons) || !Array.isArray(parsed.quiz)) {
    return null;
  }
  return parsed;
}

app.get("/api/progress", (req, res) => {
  const db = readDb();
  res.json({
    completed: db.completed,
    bestScore: db.bestScore,
    plansMade: db.plansMade,
  });
});

app.post("/api/plans", async (req, res) => {
  const topic = String(req.body?.topic || "").trim();
  const level = String(req.body?.level || "Beginner").trim();
  const minutes = Number(req.body?.minutes) || 30;

  if (!topic) {
    return res.status(400).json({ error: "Topic is required." });
  }

  let generated = null;
  try {
    generated = await generatePlanWithGemini(topic, level, minutes);
  } catch (err) {
    console.warn("Falling back to template plan generator:", err.message);
  }

  const { lessons, quiz } =
    generated || buildFallbackPlan(topic, level, minutes);
  const planId = crypto.randomUUID();

  const planRecord = {
    id: planId,
    topic,
    level,
    minutes,
    lessons,
    quiz,
    createdAt: new Date().toISOString(),
  };

  const updated = updateDb((db) => {
    db.plans[planId] = planRecord;
    db.plansMade += 1;
    return db;
  });

  res.status(201).json({
    plan: planRecord,
    stats: {
      completed: updated.completed,
      bestScore: updated.bestScore,
      plansMade: updated.plansMade,
    },
  });
});

app.post("/api/progress/toggle-lesson", (req, res) => {
  const lessonId = String(req.body?.lessonId || "").trim();
  if (!lessonId) {
    return res.status(400).json({ error: "lessonId is required." });
  }

  let isCompleted = false;
  const updated = updateDb((db) => {
    const exists = db.completed.includes(lessonId);
    if (exists) {
      db.completed = db.completed.filter((id) => id !== lessonId);
      isCompleted = false;
    } else {
      db.completed.push(lessonId);
      isCompleted = true;
    }
    return db;
  });

  res.json({
    lessonId,
    completed: isCompleted,
    stats: {
      completed: updated.completed,
      bestScore: updated.bestScore,
      plansMade: updated.plansMade,
    },
  });
});

app.post("/api/quiz/submit", (req, res) => {
  const { planId, answers } = req.body || {};
  const db = readDb();
  const plan = planId ? db.plans[planId] : null;
  const questions = plan?.quiz;

  if (!Array.isArray(questions) || questions.length === 0) {
    return res.status(404).json({ error: "Plan or quiz not found." });
  }

  if (
    !Array.isArray(answers) ||
    answers.length !== questions.length ||
    answers.some((a) => a === null || a === undefined)
  ) {
    return res
      .status(400)
      .json({ error: "Please answer all questions before submitting." });
  }

  let score = 0;
  const feedback = questions.map((q, i) => {
    const chosen = Number(answers[i]);
    const correct = chosen === q.answer;
    if (correct) score += 1;
    return {
      index: i,
      correct,
      message: correct
        ? `Q${i + 1}: Correct. ${q.why}`
        : `Q${i + 1}: Review this concept. ${q.why}`,
    };
  });

  const percent = Math.round((score / questions.length) * 100);

  const updated = updateDb((current) => {
    current.bestScore =
      current.bestScore === null
        ? percent
        : Math.max(current.bestScore, percent);
    return current;
  });

  res.json({
    score,
    total: questions.length,
    percent,
    feedback,
    stats: {
      completed: updated.completed,
      bestScore: updated.bestScore,
      plansMade: updated.plansMade,
    },
  });
});

app.post("/api/progress/reset", (req, res) => {
  const updated = updateDb((db) => {
    db.completed = [];
    db.bestScore = null;
    db.plansMade = 0;
    db.plans = {};
    return db;
  });

  res.json({
    completed: updated.completed,
    bestScore: updated.bestScore,
    plansMade: updated.plansMade,
  });
});

app.listen(PORT, () => {
  console.log(`LearnMate AI backend running at http://localhost:${PORT}`);
});
