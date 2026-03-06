# 🇳🇵 Nepal Election 2082 — Live Results Dashboard

A production-ready Node.js backend + frontend that scrapes live vote counts
from the **Election Commission of Nepal** (result.election.gov.np) for:

- **Jhapa District Constituency 5** (Constituency ID: 55)
- **Makwanpur District Constituency 1** (Constituency ID: 44)

---

## Project Structure

```
nepal-election/
├── backend/
│   ├── server.js       ← Express API server
│   ├── scraper.js      ← Multi-method ECN scraper
│   ├── package.json
│   └── .env.example    ← Copy to .env and configure
└── frontend/
    └── public/
        └── index.html  ← Dashboard UI (served by backend)
```

---

## Quick Start (Local)

```bash
# 1. Install dependencies
cd backend
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env if needed (defaults work for local dev)

# 3. Start server
npm start
# → http://localhost:3000

# For development with auto-reload:
npm run dev
```

Open http://localhost:3000 — the dashboard will auto-fetch and refresh every 30 seconds.

---

## How the Scraper Works

The scraper tries **three methods in order**, falling back automatically:

### Method 1: Direct ECN PostBack (fastest)
Sends an ASP.NET `__doPostBack` request to `result.election.gov.np` to
simulate selecting a constituency from the dropdown. This is the fastest path
and works without a browser.

### Method 2: nepalvotes.live API (reliable fallback)
`nepalvotes.live` is an independent site that re-publishes ECN data as
structured JSON. Used as a fallback if the ECN site blocks direct requests.

### Method 3: Puppeteer — headless Chrome (most reliable)
Renders the full ECN page in a real Chrome browser and extracts the data
after JavaScript execution. Slowest but most reliable. Used when both above
methods fail.

Results are **cached for 30 seconds** to avoid hammering ECN.

---

## Deployment

### Option A — Railway / Render / Fly.io (Recommended, free tier available)

```bash
# Railway:
npm install -g @railway/cli
railway login
railway init
railway up

# Render:
# Push to GitHub, connect repo on render.com
# Build command: cd backend && npm install
# Start command: cd backend && npm start
```

Set environment variables on the platform:
```
PORT=3000
ALLOWED_ORIGINS=https://your-deployed-domain.com
```

### Option B — VPS (DigitalOcean, Linode, AWS EC2)

```bash
# On your server:
git clone <your-repo>
cd nepal-election/backend
npm install

# Install PM2 for process management
npm install -g pm2
pm2 start server.js --name nepal-election
pm2 save
pm2 startup

# Nginx reverse proxy (recommended):
# proxy_pass http://localhost:3000;
```

### Option C — Docker

```dockerfile
FROM node:20-slim

# Install Chrome for Puppeteer
RUN apt-get update && apt-get install -y \
    chromium fonts-liberation --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY frontend/ ../frontend/

EXPOSE 3000
CMD ["node", "server.js"]
```

```bash
docker build -t nepal-election .
docker run -p 3000:3000 nepal-election
```

---

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/results` | Both constituencies in one call |
| `GET /api/results/jhapa-5` | Jhapa-5 only |
| `GET /api/results/makwanpur-1` | Makwanpur-1 only |
| `GET /api/health` | Health check |

### Response Format

```json
{
  "results": {
    "jhapa-5": {
      "constituencyId": "55",
      "name": "Jhapa District Constituency 5",
      "province": "Koshi Province",
      "totalRegisteredVoters": 163356,
      "totalVotesCounted": 87432,
      "percentCounted": 53.5,
      "status": "counting",
      "candidates": [
        {
          "name": "KP Sharma Oli",
          "party": "Nepal Communist Party (UML)",
          "votes": 38250,
          "rank": 1,
          "percentage": 43.75,
          "color": "#e63946",
          "partyShort": "UML"
        }
      ],
      "source": "ecn-direct",
      "scrapedAt": "2026-03-06T10:30:00.000Z",
      "fromCache": false
    }
  },
  "errors": {},
  "fetchedAt": "2026-03-06T10:30:00.000Z"
}
```

---

## Troubleshooting

**"All scrape methods failed"**
- The ECN site may be down or overloaded (common during counting)
- Wait 1–2 minutes and retry
- Check https://result.election.gov.np manually

**Puppeteer fails on deployment**
- Add `--no-sandbox` flag (already included in scraper.js)
- Ensure Chromium is installed: `apt-get install -y chromium`
- On Railway/Render, Puppeteer usually works out of the box

**CORS errors in browser**
- Set `ALLOWED_ORIGINS` in `.env` to your exact frontend URL

**Counting not started yet**
- The ECN site only shows data after counting begins at each center
- Counting typically starts a few hours after polls close

---

## Notes on ECN Website

- The site is built on ASP.NET WebForms with UpdatePanel AJAX
- Constituency IDs: Jhapa-5 = `55`, Makwanpur-1 = `44`
- The site can be slow/unresponsive during peak counting periods
- Data is updated by counting officers at district offices

---

## License
MIT — use freely. Data belongs to the Election Commission of Nepal.
