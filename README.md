# OpenTrack — GitHub Student Contribution Tracker

**OpenTrack** is a web application designed for teachers, professors, and open-source mentors to monitor student pull requests (PRs) across GitHub.

It provides continuous tracking of open-source contributions, outcome classifications (Merged vs. Open vs. Closed Unmerged), analytics from the most recent synchronization, and CSV reporting across both global public GitHub activity and targeted classroom/course scopes.

---

## 1. Architecture & Design

```
Teacher (Browser)
       │
       ▼
React + Vite Frontend (TypeScript + Tailwind CSS + Recharts)
       │
       ▼  (REST API / JWT Session Bearer)
FastAPI Backend (Python 3)
  ├── Teacher Authentication & Session Security (Argon2 + JWT)
  ├── Student Management Service (Account validation with GitHub REST)
  ├── Scope Management (Global public, Organizations, Repositories)
  ├── GitHub API Client (HTTPX, Rate-limit detection, Exponential backoff)
  ├── PR Discovery Engine (Search API qualifiers, Pagination, Date-range partitioning)
  ├── PR Processor & Deduplication (GitHub Node ID, Repo + PR# fallback)
  ├── Data Synchronization Engine (Idempotent worker, In-flight concurrency locks)
  └── Analytics & Reporting Engine (Real database aggregation, CSV export)
       │
       ▼  (SQLAlchemy 2.x + Alembic Migrations)
PostgreSQL (SQLite for development)
```

### Key Technical Characteristics:
- **Authorship Attribution**: Tracks PRs **authored** by students (using qualifier `is:pr author:USERNAME`). A student gets full credit for authoring a PR regardless of who reviews or merges it.
- **Strict Outcome Classification**:
  - `MERGED`: Verified `merged_at IS NOT NULL` from detailed GitHub PR endpoint.
  - `OPEN`: Current GitHub state is `"open"`.
  - `CLOSED_UNMERGED`: GitHub state is `"closed"` without merge timestamp.
  *(A closed PR is never assumed to be merged).*
- **Dual Tracking Modes**:
  - **Mode A (Global Public)**: Discovers student activity across all open-source repositories.
  - **Mode B (Selected Scopes)**: Filters or tracks specific GitHub Organizations or individual repositories.
  - Results are merged and deduplicated using GitHub's immutable `node_id` and unique `(repository_full_name, pr_number)` constraints.
- **GitHub API Defense**:
  - Handles 1,000-result search ceilings using automatic date-range partitioning (`created:YYYY-MM-DD..YYYY-MM-DD`).
  - Transparent coverage reporting: Flags incomplete or rate-limited scans with warnings instead of pretending scans are complete.
  - Thread-safe synchronization locks prevent overlapping sync jobs on the same student.
  - Full idempotency: Repeated sync runs refresh existing PR states without creating duplicate database rows.

---

## 2. Technology Stack

- **Backend**: Python 3.10+, FastAPI, SQLAlchemy 2.0, Pydantic v2, Alembic, HTTPX, Pytest, PyJWT, Pwdlib (Argon2).
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide React, Vitest, React Testing Library.
- **Database**: PostgreSQL in production and SQLite for local development.

---

## 3. Project Structure

```
gitcrawl/
├── backend/
│   ├── alembic/              # Database migration environments & revisions
│   ├── app/
│   │   ├── api/              # REST API endpoints (auth, students, scopes, prs, dashboard, sync, reports)
│   │   ├── core/             # Configuration settings (pydantic-settings) & security (JWT, Argon2)
│   │   ├── database/         # SQLAlchemy engine and session providers
│   │   ├── models/           # SQLAlchemy 2.0 ORM models (Teacher, Student, PullRequest, Scope, SyncLog)
│   │   ├── schemas/          # Pydantic v2 validation and response models
│   │   ├── services/         # GitHubClient, DiscoveryEngine, PRProcessor, SyncService, AnalyticsService
│   │   └── main.py           # FastAPI entrypoint, middleware, lifespan data seeding
│   ├── tests/                # Comprehensive unit, integration, and E2E test suite
│   ├── pytest.ini            # Pytest configuration
│   └── requirements.txt      # Python dependencies
├── frontend/
│   ├── src/
│   │   ├── components/       # MetricCard, StatusBadge, Header, Sidebar, AddStudentModal
│   │   ├── pages/            # Overview, Students, StudentDetail, PullRequests, Scopes, Reports, Login
│   │   ├── services/         # Typed API client connecting to FastAPI backend
│   │   ├── types/            # TypeScript interfaces
│   │   ├── App.tsx           # Main application routing and state
│   │   └── main.tsx          # React DOM entrypoint
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts        # Vite configuration with /api proxy to FastAPI
│   └── tailwind.config.js
├── .env.example              # Environment variables template
├── .gitignore
└── README.md
```

---

## 4. Getting Started Locally

### Prerequisites
- Python 3.10+ (tested on Python 3.14)
- Node.js 18+ and npm

### Step 1: Environment Setup
Copy the environment template:
```bash
cp .env.example .env
```

Edit `.env` if you have a GitHub Personal Access Token (PAT). While unauthenticated GitHub requests work with lower rate limits (60 requests/hr), adding a GitHub PAT increases limits to 5,000 requests/hr:
```ini
GITHUB_TOKEN=ghp_yourPersonalAccessTokenHere
```

### Step 2: Backend Installation & Migrations
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Run database migrations
alembic upgrade head

# Start backend server
uvicorn app.main:app --reload --port 8000
```
Backend will be live at `http://127.0.0.1:8000`.
Interactive Swagger API documentation: `http://127.0.0.1:8000/docs`.

### Step 3: Frontend Installation & Launch
In a separate terminal window:
```bash
cd frontend
npm install
npm run dev
```
Frontend will be live at `http://localhost:5173`.

---

## 5. Teacher Authentication & Initial Access

For local development, the default teacher account is created at first startup.
- **Email**: `teacher@opentrack.edu`
- **Password**: `OpenTrack2026!`

Set `INITIAL_TEACHER_EMAIL` and `INITIAL_TEACHER_PASSWORD` before first startup. Updating the environment later does not change an existing account’s password.

---

## 6. Running Tests

### Backend Tests
The backend tests cover authentication, query counts, date filters, sync recovery and teacher workflows.
```bash
cd backend
source .venv/bin/activate
pytest tests/ -v
```

### Frontend Tests & Typecheck
Execute Vitest and the production TypeScript build check:
```bash
cd frontend
npm test
npm run build
```

---

## 7. API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Service and database health check |
| `POST` | `/api/auth/login` | Authenticate teacher and issue JWT / session cookie |
| `POST` | `/api/auth/logout` | Clear teacher session |
| `GET` | `/api/auth/me` | Current teacher profile |
| `GET` | `/api/students` | List students with calculated PR counts and merge ratio |
| `POST` | `/api/students` | Validate GitHub account and register student |
| `GET` | `/api/students/{id}` | Student profile and computed metrics |
| `PATCH` | `/api/students/{id}` | Update student details or active status |
| `DELETE` | `/api/students/{id}` | Archive or delete student |
| `GET` | `/api/students/{id}/statistics` | Repository breakdown, org breakdown, additions/deletions |
| `GET` | `/api/scopes` | List tracking scopes (Global, Organization, Repository) |
| `POST` | `/api/scopes` | Add an Organization or Repository scope |
| `PATCH` | `/api/scopes/{id}` | Enable or disable scope |
| `DELETE` | `/api/scopes/{id}` | Remove scope |
| `POST` | `/api/students/{id}/sync` | Trigger discovery and detailed PR ingestion |
| `POST` | `/api/sync-all` | Bulk sync for all active students |
| `GET` | `/api/sync-logs` | Audit logs of sync runs with status and counts |
| `GET` | `/api/sync-status` | In-flight synchronization status |
| `GET` | `/api/pull-requests` | Filterable, paginated PR search across class |
| `GET` | `/api/dashboard/summary` | Class-wide summary metrics with date bounds |
| `GET` | `/api/dashboard/leaderboard` | Top students ranked by merged PRs or total PRs |
| `GET` | `/api/dashboard/activity` | Daily PR creation/merge timeline and top repos/orgs |
| `GET` | `/api/reports/csv` | Download real contribution records as a CSV file |

---

## 8. GitHub API Limitations & Mitigation Strategy

1. **GitHub Search Result Ceiling (1,000 Results Max)**:
   - GitHub's `/search/issues` returns a maximum of 1,000 results per query.
   - *Mitigation*: OpenTrack implements date-range partitioning (`PRDiscoveryEngine`) when result counts exceed 1,000, subdividing searches into temporal intervals to retrieve full history.
   - If a partition reports `incomplete_results`, OpenTrack records `is_complete=False` and surfaces a warning to the teacher.
2. **Search Rate Limits**:
   - The Search API has dedicated rate limits (30 requests/min for authenticated tokens, 10 requests/min unauthenticated).
   - *Mitigation*: OpenTrack's `GitHubClient` intercepts `x-ratelimit-remaining` and `x-ratelimit-reset` headers, pausing and backing off exponentially.
3. **Private Repositories**:
   - Global public search can only discover public repositories. If students contribute to private organization repositories, the teacher must supply a GitHub token with appropriate read permissions for that organization.

---

## 9. Deployment and dashboard performance

- **Frontend:** Vercel (Keep-alive tabs, server-side pagination at 50 rows/page, 200ms search debounce, 30-second GET cache)
- **Backend API:** Render Free Web Service (Stateless FastAPI — no continuous background sync loop)
- **Database:** Neon Free PostgreSQL (Pooled connection, `sync_jobs` persistent queue, composite indexes)
- **Background Sync:** GitHub Actions (`.github/workflows/student-sync.yml` running `scripts/sync_batch.py`)

### Render setup and rollout

Set `DATABASE_URL` on the Render web service and in GitHub Actions to the same PostgreSQL database. Production startup rejects the local SQLite fallback. Keep the API and database in nearby regions. Set a stable `SECRET_KEY`, a private initial teacher password, and the allowed frontend origin. Keep credentials out of Vite environment variables.

Deploy the API before the frontend. On existing PostgreSQL databases created by the app, startup adds missing history indexes. For databases managed by Alembic, apply `alembic upgrade head` using the backend environment. The revision keeps completed sync history and allows repeat jobs. The scheduled worker expects the schema to exist.

All student, dashboard, PR, report, scope and sync routes require teacher authentication. The frontend loads three independent dashboard sections for just the selected range. Compact summary and activity requests omit unused aggregates. Full API responses remain the default. The all-time timeline groups by local creation month. Merged counts describe PRs created in the period that have since merged.

The API caches shared classroom dashboard results for 30 seconds per process, with up to 64 entries. Local student changes and sync completion invalidate it. The browser caches reads for another 30 seconds. External worker changes can therefore take up to about a minute to appear on a new read. An already-open view refreshes when revisited or after an interactive job finishes.

### Ask GitTrack

Sign in as a teacher and open the floating robot. The built-in quick questions run against the existing database without a Groq account. For custom questions, create a [Groq API key](https://console.groq.com/keys), set `GROQ_API_KEY` in the Render backend environment and redeploy the backend. For local development put the same variable in the ignored `backend/.env` and restart FastAPI. Keep the key out of Vite and source control. Deploy the updated frontend after the API. No assistant migration or GitHub workflow change is required.

Try `Alex Lee today PRs`, then `And yesterday?` or `What about Sam?`. Use full names, unique first names or exact @usernames. Shared names offer profile choices. A question like `PRs today` uses the open student profile or the whole class on Overview. These common questions run locally, even when the custom question quota runs out.

Other examples include `List open PRs in owner/repo`, `Alex's top organizations`, `When was Sam last synced?`, `Who has the most merged PRs this month?`, `Alex contribution score` and `How do I add a student?`. Lists link to GitHub and show up to 20 results. Code totals can be incomplete when sync only has GitHub search data.

Reports use synced records. Most periods filter by PR creation date, including rankings and comparisons. A direct question like `Which PRs merged today?` uses the merge timestamp instead. Today and yesterday follow the configured dashboard timezone. “Last week” and “last month” use rolling 7-day and 30-day windows. PR growth compares counts with the preceding equal interval. Check sync times before drawing conclusions from missing records.

**Student comparisons.** Try `Alex vs Sam compare` or `compare Alex and Sam last 7 days`. These run locally on the backend and default to all time when no period is given. First names work when unique. For a shared name, select the matching profile or use an exact @username. The comparison shows up to four active students, the top 60 external repository owners (shared owners first), and links to recent decided PRs. An external owner can be an individual. Open PRs and the student's own repositories are excluded from scoring. No decisions means no score.

**Contribution score (0–5).** GitTrack adds three components across all external owners in the selected creation window, including owners beyond the display limit.

- Acceptance earns up to 2 points, calculated as twice the share of decided external PRs that merged.
- Volume earns 0.10 per external merge, up to 1 point.
- Project reach earns up to 2 points from the 20 highest-weighted external merges. Each distinct calendar year of indexed program participation by the owner is worth 0.02 per merge, capped at 0.10. Alternatively, 100, 500, 1,000, 5,000 or 10,000 GitHub stars on that specific repository earn 0.02, 0.04, 0.06, 0.08 or 0.10 respectively. The higher value applies once per merge. Ties are attributed in repository name order.

Expand the reach points for the credited repositories. Missing evidence earns no extra points. Program history and stars are indicators of project reach. Review the changes themselves to judge engineering quality. These weights only affect student comparisons.

**Repository metadata.** The scheduled sync uses leftover runtime after student jobs to check up to 20 distinct public repositories per run through GitHub's REST API. It refreshes records after seven days and prioritizes missing entries. The API creates the new `repository_stats` cache table at startup. Alembic installations can run `alembic upgrade head`. Comparisons use the latest cached stars even for historical periods, so scores may change as coverage improves. No GitHub calls run in a comparison.

**Program history.** Counts cover the 2022–2026 snapshot of [Google Summer of Code](https://summerofcode.withgoogle.com/archive), [CNCF LFX mentorship](https://github.com/cncf/mentoring/blob/main/programs/README.md) and [Outreachy alumni cohorts](https://www.outreachy.org/alums/). Each owner counts once per year, term or cohort respectively. Expand an owner for the source records. Coverage is partial. Unknown matches show a dash. Overlapping programs in the same year count once for project reach. To refresh the bundled data, review the owner aliases and years in `scripts/build_program_history.py`, run it with the backend Python environment and review the resulting JSON diff. No archive requests run during chat.

The teacher-only `POST /api/assistant` sends custom question text, one previous question for context and a profile-open flag to Groq. This includes any identifying information typed into those questions. Avoid sensitive details and review [Groq data controls](https://console.groq.com/docs/your-data) before enabling the integration. Groq selects an approved report using `openai/gpt-oss-120b` or explains a GitTrack concept. GitTrack queries the database and renders the results locally. It never executes generated SQL or sends student records, report results, or login credentials to the model. Chat history stays in memory for the current page and can be cleared from the chat header.

Reports use the shared 30-second cache. Custom questions use at most one Groq request each, with two concurrent calls, ten calls per rolling minute and 100 per rolling day per backend process. These counters reset on restart. Provider quotas and token limits still apply. Check the [Groq limits page](https://console.groq.com/settings/limits) for your account. Quick questions remain available when the key is missing or the AI quota runs out.

### Required GitHub Repository Secrets
Add these under **Settings → Secrets and variables → Actions**:
- `DATABASE_URL` — Neon Pooled PostgreSQL connection string (same DB used by Render)
- `GH_PAT` — GitHub personal access token for the scheduled worker. For public activity, use a fine-grained token with public read access.

### GitHub reports 401 Bad credentials
For **Sync Now**, update `GITHUB_TOKEN` in the Render backend's Environment settings and select **Save and deploy**. Use the raw token value. After deployment, retry one student and check **Last Synced**. For a scheduled run, check the separate `GH_PAT` Actions secret. A rejected token stops that batch and releases unstarted jobs. Keep tokens out of frontend settings and logs.

### Scheduled & Manual Sync
- **Scheduled:** Runs every 15 minutes (`7,22,37,52 * * * *` UTC) via `opentrack-sync` concurrency group (`cancel-in-progress: false`).
- **Manual:** Trigger via **Actions → OpenTrack Student Sync → Run workflow** (configurable `batch_size` and `max_runtime_seconds`).
- **Teacher requests** save the job before returning. The API tries to start up to two interactive jobs in the background. The scheduled worker handles overflow and recovers expired leases. Student creation still waits for GitHub username validation. The UI tracks the returned ID at `GET /api/sync-jobs/{job_id}`.
- **Freshness** depends on GitHub access, job duration and runner availability. The workflow checks for students whose last successful sync is older than four hours. The default batch limit is 80 per run.
- **Recovery:** Jobs use 15-minute leases (`locked_until`). Interrupted runs automatically release expired leases for the next execution.

---

## 10. License

OpenTrack is distributed under the MIT License.
