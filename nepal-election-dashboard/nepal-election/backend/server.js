require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const NodeCache = require('node-cache');
const path = require('path');
const { scrapeConstituency } = require('./scraper');

const app = express();
const PORT = process.env.PORT || 3000;

// Cache results for 30 seconds (avoids hammering ECN)
const cache = new NodeCache({ stdTTL: 30, checkperiod: 10 });

// CORS — allow your frontend domain in production
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:3000', 'http://localhost:5173'];

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('Not allowed by CORS'));
  }
}));

app.use(express.json());

// Serve frontend static files
app.use(express.static(path.join(__dirname, '../frontend/public')));

// Rate limiting — max 60 requests/minute per IP
const limiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true });
app.use('/api', limiter);

// ── Constituency IDs on result.election.gov.np ──────────────────────────────
// Jhapa-5 = 55, Makwanpur-1 = 44
// These were confirmed from the ECN 2079 portal structure
const CONSTITUENCIES = {
  'jhapa-5':      { id: '55', name: 'Jhapa District Constituency 5',      province: 'Koshi Province',   totalVoters: 163356 },
  'makwanpur-1':  { id: '44', name: 'Makwanpur District Constituency 1',  province: 'Bagmati Province', totalVoters: 158423 },
};

// ── GET /api/results/:slug ───────────────────────────────────────────────────
app.get('/api/results/:slug', async (req, res) => {
  const slug = req.params.slug;
  const constituency = CONSTITUENCIES[slug];

  if (!constituency) {
    return res.status(404).json({ error: `Unknown constituency: ${slug}` });
  }

  // Return cached data if fresh
  const cacheKey = `result_${slug}`;
  const cached = cache.get(cacheKey);
  if (cached) {
    return res.json({ ...cached, fromCache: true });
  }

  try {
    const data = await scrapeConstituency(constituency.id, constituency);
    cache.set(cacheKey, data);
    return res.json({ ...data, fromCache: false });
  } catch (err) {
    console.error(`[${slug}] Scrape error:`, err.message);
    // Return last known data if scrape fails
    const stale = cache.get(`${cacheKey}_stale`);
    if (stale) return res.json({ ...stale, fromCache: true, stale: true });
    return res.status(503).json({ error: 'Could not fetch data. ECN site may be down or counting not yet started.' });
  }
});

// ── GET /api/results (both constituencies) ───────────────────────────────────
app.get('/api/results', async (req, res) => {
  const results = {};
  const errors = {};

  await Promise.allSettled(
    Object.entries(CONSTITUENCIES).map(async ([slug, info]) => {
      const cacheKey = `result_${slug}`;
      const cached = cache.get(cacheKey);
      if (cached) { results[slug] = { ...cached, fromCache: true }; return; }
      try {
        const data = await scrapeConstituency(info.id, info);
        cache.set(cacheKey, data);
        cache.set(`${cacheKey}_stale`, data, 3600); // keep stale for 1hr
        results[slug] = { ...data, fromCache: false };
      } catch (err) {
        errors[slug] = err.message;
        const stale = cache.get(`${cacheKey}_stale`);
        if (stale) results[slug] = { ...stale, fromCache: true, stale: true };
      }
    })
  );

  res.json({ results, errors, fetchedAt: new Date().toISOString() });
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ── Catch-all: serve frontend ─────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/public/index.html'));
});

app.listen(PORT, () => {
  console.log(`\n🇳🇵  Nepal Election 2082 Server running on http://localhost:${PORT}`);
  console.log(`   API: http://localhost:${PORT}/api/results\n`);
});
