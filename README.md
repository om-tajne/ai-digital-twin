# AI Digital Twin

An AI-powered study assistant for uploading PDF notes, practicing RAG quizzes and oral Viva exams, tracking topic mastery, and planning spaced-repetition revision.

## Prerequisites

- **Node.js** 18+ and **Python** 3.10+
- **Docker Desktop** (running — starts PostgreSQL + `pgvector` and Redis automatically)
- **Gemini API key** — https://aistudio.google.com/apikey

## Quick Start

1. **Clone and start all services** (or double-click `start.bat` on Windows):
   ```bash
   git clone https://github.com/om-tajne/ai-digital-twin.git
   cd ai-digital-twin
   npm start
   ```
   On the first run, `npm start` creates `.env` from `.env.example`, installs Node and Python dependencies, starts PostgreSQL (`:5434`) and Redis (`:6379`) in Docker, and launches the Node API (`:5000`), FastAPI (`:8000`), Celery worker, and React app (`:5173`).

2. **Add your API key:** Open `.env`, set `GEMINI_API_KEY=...`, and restart `npm start`.

3. **Open the app:** Go to **http://localhost:5173**.

### Alternative Run Options

- **Run everything in Docker:**
  ```bash
  cp .env.example .env   # add your GEMINI_API_KEY in .env
  npm run docker:up      # UI at http://localhost:5173
  npm run docker:down    # stop containers
  ```
- **Use your own Postgres (`pgvector`) & Redis:** Set `DATABASE_URL` and `REDIS_URL` in `.env`, then run:
  ```bash
  SKIP_DOCKER=1 npm start          # macOS / Linux
  $env:SKIP_DOCKER=1; npm start    # Windows PowerShell
  ```
- **Scanned PDFs (OCR):** Docker already includes Tesseract and Poppler. For `npm start`, install Tesseract and Poppler on your `PATH`, or set `TESSERACT_CMD` and `POPPLER_PATH` in `.env`.
- **Payments (optional):** Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `.env` to test the Pro Plan checkout.

## Demo Data (Optional)

Seed sample PDFs, quizzes, Viva sessions, mastery scores, and revision schedules:

```bash
npm run seed
```

Then click **Demo Student (Pro)** or **Demo Student (Free)** on `/login`, or sign in with:
- **Pro:** `demo@aidigitaltwin.com` / `Demo@1234`
- **Free:** `demo.free@aidigitaltwin.com` / `Demo@1234`

## How to Use

1. **Sign up or log in** (`/login` or `/signup`).
2. **Upload notes** via **Upload documents** (`/upload-pdf`) or **Library** (`/library`).
3. **Practice** in **Test Practice** (`/test`) — choose **Quiz Mode** for MCQ quizzes grounded in your notes, or **Viva Mode** for an AI oral exam.
4. **Review progress:**
   - **Top Struggles** (`/dashboard`) — weak topics and mastery tracking
   - **Study Planner** (`/study-planner`) — spaced-repetition revision schedule
   - **Parents Dashboard** (`/parents-dashboard`) — guardian progress view
   - **Student Profile** (`/student-profile`) & **Pro Plan** (`/payment`)

## Run Backend Tests

```bash
cd fastapi-backend
pytest
```
