const $ = (id) => document.getElementById(id);
const API_BASE = "";

let state = { completed: [], bestScore: null, plansMade: 0 };
let currentPlan = null;

function renderStats() {
  $("completedCount").textContent = state.completed.length;
  $("bestScore").textContent =
    state.bestScore === null ? "—" : state.bestScore + "%";
  $("plansMade").textContent = state.plansMade;
}

async function fetchProgress() {
  try {
    const res = await fetch(`${API_BASE}/api/progress`);
    if (!res.ok) throw new Error("Failed to load progress");
    state = await res.json();
    renderStats();
  } catch (err) {
    console.error(err);
  }
}

function renderLessons(lessons) {
  $("lessons").innerHTML = "";
  lessons.forEach((lesson, index) => {
    const done = state.completed.includes(lesson.id);
    const card = document.createElement("div");
    card.className = "lesson";
    card.innerHTML = ` <span class="number">${index + 1}</span> <div class="lesson-info"> <strong>${lesson.title}</strong> <small>${lesson.description} · ${lesson.minutes} min</small> </div> <button class="complete ${done ? "done" : ""}" type="button">${ done ? "Completed ✓" : "Mark done" }</button> `;

    const btn = card.querySelector("button");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/progress/toggle-lesson`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lessonId: lesson.id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not update lesson");

        state = data.stats;
        renderStats();
        btn.classList.toggle("done", data.completed);
        btn.textContent = data.completed ? "Completed ✓" : "Mark done";
      } catch (err) {
        console.error(err);
      } finally {
        btn.disabled = false;
      }
    });

    $("lessons").appendChild(card);
  });
}

function renderQuiz(questions) {
  $("quiz").innerHTML = "";
  questions.forEach((q, i) => {
    const block = document.createElement("div");
    block.className = "question";
    const options = q.options
      .map(
        (option, j) =>
          `<label class="option"><input type="radio" name="q${i}" value="${j}"> ${option}</label>`
      )
      .join("");
    block.innerHTML = `<p>${i + 1}. ${q.q}</p>${options}`;
    $("quiz").appendChild(block);
  });

  const submit = document.createElement("button");
  submit.className = "primary";
  submit.type = "button";
  submit.textContent = "Submit answers";
  submit.addEventListener("click", () => gradeQuiz(questions));
  $("quiz").appendChild(submit);
}

async function gradeQuiz(questions) {
  const answers = questions.map((_, i) => {
    const selected = document.querySelector(`input[name="q${i}"]:checked`);
    return selected ? Number(selected.value) : null;
  });

  if (answers.some((a) => a === null)) {
    $("quizResult").textContent =
      "Please answer all questions before submitting.";
    $("quizResult").classList.remove("hidden");
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/quiz/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planId: currentPlan?.id, answers }),
    });
    const data = await res.json();
    if (!res.ok) {
      $("quizResult").textContent = data.error || "Could not submit quiz.";
      $("quizResult").classList.remove("hidden");
      return;
    }

    state = data.stats;
    renderStats();

    const advice =
      data.percent === 100
        ? "Excellent work! You have understood this quiz."
        : data.percent >= 60
        ? "Good effort. Review the explanations below and practise again."
        : "Start by revisiting the lesson basics, then try the quiz again.";

    $("quizResult").innerHTML = ` <strong>Your score: ${data.score}/${data.total} (${ data.percent }%)</strong><br> ${advice}<br><br> ${data.feedback.map((item) => "• " + item.message).join("<br>")} `;
    $("quizResult").classList.remove("hidden");
  } catch (err) {
    console.error(err);
  }
}

$("planForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const topic = $("topic").value.trim();
  if (!topic) return;

  const level = $("level").value;
  const minutes = Number($("minutes").value);
  const submitBtn = $("planForm").querySelector('button[type="submit"]');
  submitBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic, level, minutes }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to generate plan");

    currentPlan = data.plan;
    state = data.stats;
    renderStats();

    $("planTitle").textContent = `Your ${currentPlan.topic} learning path`;
    $(
      "planSummary"
    ).textContent = `Designed for a ${currentPlan.level.toLowerCase()} learner with ${ currentPlan.minutes } minutes available. Complete each step at your own pace.`;

    renderLessons(currentPlan.lessons);
    renderQuiz(currentPlan.quiz);

    $("planSection").classList.remove("hidden");
    $("quizSection").classList.remove("hidden");
    $("quizResult").classList.add("hidden");
    $("planSection").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    console.error(err);
  } finally {
    submitBtn.disabled = false;
  }
});

$("resetBtn").addEventListener("click", async () => {
  if (!confirm("Reset all saved LearnMate demo progress?")) return;
  try {
    const res = await fetch(`${API_BASE}/api/progress/reset`, {
      method: "POST",
    });
    if (!res.ok) throw new Error("Failed to reset progress");
    state = await res.json();
    currentPlan = null;
    renderStats();
    $("planSection").classList.add("hidden");
    $("quizSection").classList.add("hidden");
  } catch (err) {
    console.error(err);
  }
});

fetchProgress();
