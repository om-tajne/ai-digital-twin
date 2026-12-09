# AI Digital Twin

AI Digital Twin is a personal study assistant built to help students learn faster from their own PDF notes. You can upload lecture notes, practice MCQs grounded in those notes, spot weak topics automatically, plan daily revision using spaced repetition, and view progress summaries.

---

## How to Use (For New Users)

If you are opening the app for the first time, just follow these steps:

1. **Create an Account (`/signup` or `/login`)**
   - Sign up with your name, email, and password, then log in.

2. **Upload Your Notes (`/library` or `/upload-pdf`)**
   - Go to **Library**, click to upload one or more PDF files, and type a clear subject name (for example, `Operating System`).
   - Wait a few seconds while the app reads the PDF (even scanned PDFs via OCR) and saves searchable chunks.

3. **Practice with a Quiz or Oral Viva (`/test` and `/viva`)**
   - Open **Test Practice**, pick your subject (and optionally narrow down to specific notes or topics), and choose:
     - **Quiz Mode:** Multiple-choice questions created from your uploaded PDFs.
     - **Viva Mode:** An AI examiner asks oral/text questions and evaluates your explanation.
   - Submit your test to immediately see your **Accuracy**, **Mastery**, and answer breakdown.

4. **Check Your Weak Areas (`/dashboard` — Top Struggles)**
   - Visit **Top Struggles** to see which topics need the most attention right now, ranked from highest urgency to lowest.
   - Click **Practice Now** on any struggle card to jump straight into a focused practice set for that topic.

5. **Follow Your Daily Revision Plan (`/study-planner`)**
   - Open **Study Planner** to see a realistic daily to-do list made from your weak spots.
   - Pick your comfortable **Daily limit** (`30m` to `3h` in the dropdown; default `1h`). Extra tasks overflow to upcoming days and pull back to Today if you raise your limit.
   - After studying a card, click **Revised** (schedules it farther out) or **Still hard** (schedules it again for tomorrow).

6. **Track Progress (`/student-profile` & `/parents-dashboard`)**
   - **Student Profile:** Quick, read-only cards showing each topic's mastery percentage, color bar, `Correct / Total`, and BKT score.
   - **Parents Dashboard:** High-level subject averages, letter grades, growth timeline chart, and weak areas (`< 70%`).

---

## Project Structure

| Path | Description |
| :--- | :--- |
| `frontend/src/pages/` | React UI pages (`Home`, `Library`, `TestPage`, `VivaRoom`, `Dashboard`, `StudyPlanner`, `ParentsOverview`, `StudentProfile`, `PDFUpload`, `Login`, `Signup`) |
| `fastapi-backend/app/api/routes.py` | REST and WebSocket API endpoints |
| `fastapi-backend/app/services/` | BKT mastery, Top Struggles, SM-2 planner, RAG, Viva, LLM, and PDF/OCR services |
| `fastapi-backend/worker/` | Celery background worker for PDF processing and quiz pre-warming |
| `fastapi-backend/tests/` | Pytest unit and integration test suite |
| `node-backend/` | Express gateway for JWT login, signup, and student proxies |
| `database/` | Shared SQLAlchemy models, migrations, and syllabus weight seeders |
| `scripts/` | Cross-platform startup helper (`start.js`) |
| `docker-compose.yml` | Multi-container Docker setup |
| [`scope.md`](scope.md) | Project scope and future roadmap notes |

---

## Formulas Used on Each Page

### 1. Test Practice — Quiz Mode (`/test`) & Viva Mode (`/viva`)
- **Quiz Accuracy (%):**
  ```text
  Accuracy = round((Correct Answers / Total Questions) * 100)
  ```
- **Viva Score (`0–10`) & Accuracy (%):**
  Each spoken or typed answer is graded from **`0` to `10`** (`>= 7` = **Correct**, `4–6.9` = **Partial**, `< 4` = **Incorrect**). Answers scoring **`>= 7`** count as correct when updating topic mastery.
  ```text
  Average Score = sum(Question Scores) / Total Questions
  Viva Accuracy = round((Average Score / 10) * 100)
  ```
- **Topic Mastery Update — Bayesian Knowledge Tracing (BKT):**
  After **every** Quiz or Viva question, your probability of knowing that topic (`P(L)`) updates using four fixed BKT constants:
  - Starting prior knowledge: `P(L0) = 0.30` (30%)
  - Learning rate per practice step: `P(Transit) = 0.10` (10%)
  - Lucky guess chance: `P(Guess) = 0.25` (25%, like a 4-option MCQ)
  - Careless mistake chance: `P(Slip) = 0.10` (10%)

  ```text
  If you answered CORRECTLY:
    P(L | obs) = [ P(L) * (1 - 0.10) ] / [ P(L) * (1 - 0.10) + (1 - P(L)) * 0.25 ]

  If you answered INCORRECTLY:
    P(L | obs) = [ P(L) * 0.10 ] / [ P(L) * 0.10 + (1 - P(L)) * (1 - 0.25) ]

  New Mastery Probability:
    P(L_new) = round( P(L | obs) + (1 - P(L | obs)) * 0.10 , 4 )
  ```
  *In simple terms:* Starting at `30%`, getting **1/1** right moves a topic to **`64.61%`**, getting **2/2** right reaches **`88.11%`** (crossed the `85%` mastery bar), and **3/3** reaches **`96.75%`**. On the Quiz Results screen, the **Mastery** card shows the rounded average of these updated topic percentages.

### 2. Top Struggles (`/dashboard`)
Topics are filtered and ranked so you only focus on genuine weak spots:
- **Which topics are hidden:**
  1. Already mastered topics (`mastery >= 0.85`, i.e. **`85%+`**).
  2. Topics where you haven't missed a single question yet (`total_questions > 0` and `correct_answers >= total_questions`, such as `1/1 = 64.61%`), so 100%-correct topics don't clutter your struggle list.
- **Struggle Index Formula:**
  ```text
  Struggle Score = (1 - Mastery) * Syllabus Weight * Time Decay
  ```
  - **Weakness:** `1 - Mastery` (for example, `20%` mastery = `0.80` weakness).
  - **Syllabus Weight:** Topic importance multiplier from `syllabus_weights` (defaults to **`1.0`**).
  - **Time Decay:** Grows slowly the longer you haven't practiced that topic:
    ```text
    Time Decay = 1 + (1 - exp(-days_since_practice / 30))
    ```
    *(Starts near **`1.0`** right after practice, approaches **`2.0`** over long inactivity, and defaults to **`1.5`** if no practice timestamp exists.)*
- **Urgency Badges:**
  - `>= 1.20` → **Critical Priority**
  - `>= 0.75` → **High Priority**
  - `>= 0.45` → **Moderate Priority**
  - `< 0.45` → **Low Priority**

### 3. Study Planner (`/study-planner`)
Turns active weak topics from Top Struggles (`< 85%` mastery with missed questions, capped at `20` topics balanced round-robin across subjects) into a daily schedule using **SM-2 Spaced Repetition**:
- **Task Priority:** `HIGH` if `struggle_score >= 0.75` (or overdue), `MEDIUM` if `>= 0.45`, else `LOW`.
- **Estimated Study Time per Topic:**
  ```text
  Estimated Minutes = clamp(10, 30, round(15 * (1 + struggle_score * 0.5) * syllabus_weight))
  ```
  *(Always between **`10`** and **`30`** minutes per card.)*
- **SM-2 Interval & Easiness Formula** (starts at Easiness Factor `EF = 2.5`, minimum `1.3`):
  ```text
  EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
  ```
  - Clicking **Revised** (`q = 5`) grows the streak `n`:
    - `n = 1` → **1 day**
    - `n = 2` → **6 days**
    - `n > 2` → **`round(previous_interval * EF')` days**
  - Clicking **Still hard** (`q = 2`, below pass threshold `3`) resets the streak (`n = 0`) and schedules a retry for **tomorrow (`1 day`)**.
  - *(Reviews only update SM-2 spaced-repetition intervals; Quiz and Viva results own topic mastery and question counts.)*
- **Daily Workload Balancing:** Topics are spread across subjects by highest struggle first up to your **Daily limit** (`30m–3h` in the dropdown, `15–240` min in the API; default **`60` min**). Tasks that don't fit Today overflow to upcoming days and automatically pull back to Today if you raise your Daily limit (while respecting already-completed minutes today and future SM-2 review dates).

---

## Prerequisites & Quick Start

### Prerequisites
- **Node.js** 18+ and **Python** 3.10+
- **Docker Desktop** (running — starts PostgreSQL + `pgvector` and Redis automatically)
- **Gemini API key** — https://aistudio.google.com/apikey

### Quick Start

1. **Clone the repository:**
   ```bash
   git clone https://github.com/kishan-patel-cyart/ai-digital-twin.git
   cd ai-digital-twin
   ```

2. **Create `.env` and add your Gemini API key:**
   Create `.env` from `.env.example` (e.g. `cp .env.example .env`, or run `npm start` once to create `.env` automatically), then open `.env` and insert your own `GEMINI_API_KEY=...` (from https://aistudio.google.com/apikey).

3. **Start all services** (or double-click `start.bat` on Windows):
   ```bash
   npm start
   ```
   On the first run, `npm start` installs Node and Python dependencies, starts PostgreSQL (`:5434`) and Redis (`:6379`) in Docker, and launches the Node API (`:5000`), FastAPI (`:8000`), Celery worker, and React app (`:5173`). *(Or run `docker compose up --build` after configuring `.env`.)*

4. **Open the app:** Go to **http://localhost:5173**.
