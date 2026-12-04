# Job Copilot Hub

An AI-assisted job automation dashboard for discovering and evaluating roles across LinkedIn, Instahyre, and Naukri. It uses Google Gemini for match analysis and Playwright for browser workflows, and includes a persistent SQLite application history.

> [!WARNING]
> Browser automation and live application submission may violate a job platform's terms of service. Keep `DRY_RUN=true` until you understand the behavior and have permission to use automation on each platform. The live mode may submit applications or otherwise perform actions on your accounts.

## Features

- Responsive web dashboard for managing candidate data and jobs
- Gemini-powered job match scores, summaries, matching skills, missing skills, and cover notes
- Curated job feed with platform, status, score, and text filtering
- LinkedIn, Instahyre, and Naukri Playwright modules
- Single-job and multi-platform automation controls
- Custom job-platform search and login URLs
- Daily application limits and minimum-match thresholds
- SQLite storage for curated jobs, applications, custom platforms, and blacklisted companies
- Persistent browser sessions for one-time platform login
- Docker and Oracle Cloud deployment support

## Requirements

- Node.js 22 or later
- npm
- Google Gemini API key
- Playwright Chromium browser
- Docker and Docker Compose for container deployment

## Quick Start

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Edit `.env` and add your Gemini API key:

```dotenv
GEMINI_API_KEY=your_gemini_api_key_here
DRY_RUN=true
MAX_DAILY_APPLICATIONS=25
MIN_MATCH_SCORE=70
HEADLESS=false
USER_DATA_DIR=./browser-profile
```

Review and update `config/profile.json` with your personal details, resume path, skills, target roles, locations, and screening answers.

Place your resume at the path configured in `resumePath` (the included example uses `./resume.pdf`).

Start the web application:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For a production build:

```bash
npm run build
npm run start:prod
```

## Configuration

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Google Gemini API key used for AI analysis |
| `DRY_RUN` | `true` | Prevents live application submissions when enabled |
| `MAX_DAILY_APPLICATIONS` | `25` | Maximum recorded applications per day |
| `MIN_MATCH_SCORE` | `70` | Minimum score used for automation decisions |
| `HEADLESS` | `false` | Runs Playwright Chromium in headless mode when `true` |
| `USER_DATA_DIR` | `./browser-profile` | Persistent browser profile and login-session directory |
| `PORT` | `3000` | Web server port |

### Candidate Profile

`config/profile.json` is validated by the Zod schema in `src/config/profile.schema.ts`. It contains:

- Personal information and resume path
- Current role, experience, compensation, notice period, and summary
- Primary and secondary skills
- Target titles, locations, work modes, and blocked companies
- Work authorization and custom screening answers

Updating the profile through the web dashboard saves the file and can trigger a new job scan.

## Usage

### Web Dashboard

The dashboard provides:

- A combined, scored job feed
- Platform-specific filtering
- Keyword search
- Manual job analysis from a URL or pasted description
- Candidate profile editing
- Custom platform management
- Dry-run/live mode controls
- Daily application quota and status information
- AI auto-apply actions

### CLI Commands

```bash
# Start the web server with TypeScript hot reload
npm run dev

# Run one complete build
npm run build

# Start the compiled web server
npm run start:prod

# Collect jobs across configured platforms
npm run scan

# Seed sample jobs
npm run seed

# Run the multi-platform CLI automation
npm run apply

# Run a platform-specific CLI automation test
npm run apply:linkedin
npm run apply:instahyre
npm run apply:naukri
```

The CLI supports platform and limit arguments:

```bash
npx tsx src/index.ts --platform=linkedin --limit=3
npx tsx src/index.ts --platform=naukri --limit=5
npx tsx src/index.ts --platform=all --limit=3
```

Setup and integration checks:

```bash
npm run test:setup
npm run test:ai
npm run test:db
```

## Browser Login

For interactive login, set `HEADLESS=false`, start the application or platform CLI, and complete authentication in the Playwright browser window. The session is stored in `USER_DATA_DIR`.

Docker deployments mount the local `browser-profile` directory, so login sessions can be preserved across container restarts.

## Docker

Build and start the application:

```bash
docker compose up --build -d
```

Open [http://localhost:3000](http://localhost:3000).

View logs and stop services:

```bash
docker compose logs -f app
docker compose down
```

The Compose configuration persists:

- `data/` for the SQLite database
- `config/` for the candidate profile
- `browser-profile/` for login sessions

## Deployment

For Oracle Cloud, Nginx, GoDaddy DNS, HTTPS, PM2, and Docker instructions, see [DEPLOYMENT_ORACLE.md](DEPLOYMENT_ORACLE.md).

The repository also includes:

- `deploy.sh` for rsync deployment and Docker recreation
- `scripts/upload-to-oracle.sh` for uploading project files
- `scripts/deploy-oracle.sh` for server-side setup

Before using deployment scripts, replace placeholder server, SSH key, remote directory, and domain values with your own infrastructure details.

## API Overview

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/profile` | Read candidate profile |
| `POST` | `/api/profile` | Update candidate profile |
| `GET` | `/api/feed` | Get curated jobs and statistics |
| `POST` | `/api/scan` | Start a background job scan |
| `POST` | `/api/jobs/status` | Update a curated job status |
| `POST` | `/api/analyze-job` | Analyze a job description |
| `POST` | `/api/extract-url` | Extract job details from a URL |
| `GET/POST/DELETE` | `/api/platforms[/<slug>]` | Manage custom platforms |
| `POST` | `/api/platforms/open-login` | Open a platform login session |
| `POST` | `/api/platforms/check-session` | Check a platform browser session |
| `GET/POST` | `/api/settings` | Read or update automation settings |
| `POST` | `/api/auto-apply` | Start single-job or multi-platform auto-apply |
| `GET` | `/api/applications` | Read recorded applications |

## Data and Privacy

The application stores candidate and job data locally by default:

- Candidate profile: `config/profile.json`
- Job and application records: `data/job_applications.db`
- Browser sessions: `browser-profile/`
- Gemini API data is sent to Google's Gemini API when AI features are used

Do not commit `.env`, browser profiles, database files, credentials, or personal resume/profile data. The included `.gitignore` excludes the local browser profile and SQLite database files.

## License

ISC
