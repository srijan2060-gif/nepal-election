/**
 * ECN Scraper for Nepal Election 2082
 * ─────────────────────────────────────
 * The ECN result portal (result.election.gov.np) is an ASP.NET WebForms
 * application. Data is loaded via __doPostBack / UpdatePanel calls.
 *
 * Strategy:
 *   1. Try a direct POST request to trigger the UpdatePanel for the constituency
 *   2. If that fails or returns no data, use Puppeteer (headless Chrome) to
 *      render the page and extract table data
 *   3. If Puppeteer is unavailable (e.g. resource-limited host), fall back to
 *      the nepalvotes.live unofficial API which re-publishes ECN data
 */

const axios  = require('axios');
const cheerio = require('cheerio');

// ─── Party metadata ────────────────────────────────────────────────────────────
const PARTY_META = {
  'Nepal Communist Party (UML)':            { short: 'UML',    color: '#e63946' },
  'CPN UML':                                { short: 'UML',    color: '#e63946' },
  'Nepali Congress':                        { short: 'NC',     color: '#1565c0' },
  'Rastriya Swatantra Party':               { short: 'RSP',    color: '#ff7d00' },
  'Nepal Communist Party (Maoist Centre)':  { short: 'Maoist', color: '#b71c1c' },
  'Rastriya Prajatantra Party':             { short: 'RPP',    color: '#7b1fa2' },
  'Nepali Communist Party':                 { short: 'NCP',    color: '#c62828' },
  'Janamat Party':                          { short: 'JM',     color: '#00695c' },
  'Janata Samajwadi Party, Nepal':          { short: 'JSP',    color: '#006064' },
  'Rastriya Prajatantra Party Nepal':       { short: 'RPP',    color: '#7b1fa2' },
  'Federal Democratic National Forum':      { short: 'FDNF',   color: '#4a148c' },
  'Shram Sanskriti Party':                  { short: 'SSP',    color: '#37474f' },
  'Rastriya Mukti Party Nepal':             { short: 'RMP',    color: '#1b5e20' },
  'Independent':                            { short: 'IND',    color: '#546e7a' },
};

function getPartyMeta(name) {
  if (!name) return { short: '?', color: '#455a64' };
  for (const key of Object.keys(PARTY_META)) {
    if (name.toLowerCase().includes(key.toLowerCase())) return PARTY_META[key];
  }
  return { short: name.substring(0, 5), color: '#455a64' };
}

// ─── Method 1: Direct ASP.NET PostBack ────────────────────────────────────────
async function scrapeViaPostback(constituencyId) {
  const BASE_URL = 'https://result.election.gov.np/ElectionResult2082.aspx';
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Referer': BASE_URL,
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'X-MicrosoftAjax': 'Delta=true',
  };

  // First GET to get ViewState
  const getResp = await axios.get(BASE_URL, { headers, timeout: 15000 });
  const $ = cheerio.load(getResp.data);

  const viewState         = $('#__VIEWSTATE').val() || '';
  const viewStateGen      = $('#__VIEWSTATEGENERATOR').val() || '';
  const eventValidation   = $('#__EVENTVALIDATION').val() || '';

  if (!viewState) throw new Error('Could not get ASP.NET ViewState');

  // POST to select the constituency
  const postBody = new URLSearchParams({
    '__EVENTTARGET':          'ctl00$ContentPlaceHolder1$ddlConstituency',
    '__EVENTARGUMENT':        '',
    '__VIEWSTATE':            viewState,
    '__VIEWSTATEGENERATOR':   viewStateGen,
    '__EVENTVALIDATION':      eventValidation,
    'ctl00$ContentPlaceHolder1$ddlConstituency': constituencyId,
    '__ASYNCPOST':            'true',
  });

  const postResp = await axios.post(BASE_URL, postBody.toString(), {
    headers, timeout: 20000
  });

  return parseECNHtml(postResp.data, constituencyId);
}

// ─── Method 2: Puppeteer (headless browser) ───────────────────────────────────
async function scrapeViaPuppeteer(constituencyId) {
  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch {
    throw new Error('Puppeteer not available');
  }

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    await page.goto('https://result.election.gov.np/ElectionResult2082.aspx', {
      waitUntil: 'networkidle2', timeout: 30000
    });

    // Select constituency from dropdown
    await page.select('#ContentPlaceHolder1_ddlConstituency', constituencyId);
    await page.waitForNetworkIdle({ timeout: 10000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 2000));

    const html = await page.content();
    return parseECNHtml(html, constituencyId);
  } finally {
    await browser.close();
  }
}

// ─── Method 3: nepalvotes.live unofficial API ─────────────────────────────────
async function scrapeViaNepalVotes(constituencyId, meta) {
  // nepalvotes.live publishes structured JSON from ECN
  // Constituency slugs map: 55 → jhapa-5, 44 → makwanpur-1
  const SLUG_MAP = { '55': 'jhapa-5', '44': 'makwanpur-1' };
  const slug = SLUG_MAP[constituencyId];
  if (!slug) throw new Error(`No slug mapping for constituency ${constituencyId}`);

  const url = `https://nepalvotes.live/api/constituency/${slug}`;
  const resp = await axios.get(url, {
    timeout: 15000,
    headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' }
  });

  const d = resp.data;

  // Normalize nepalvotes.live response to our format
  const candidates = (d.candidates || []).map((c, i) => ({
    name:      c.name || c.candidate_name,
    party:     c.party || c.party_name,
    votes:     parseInt(c.votes || c.vote_count || 0),
    symbol:    c.symbol,
    color:     getPartyMeta(c.party || c.party_name).color,
    partyShort: getPartyMeta(c.party || c.party_name).short,
  }));

  candidates.sort((a, b) => b.votes - a.votes);
  candidates.forEach((c, i) => c.rank = i + 1);

  const totalVotes = candidates.reduce((s, c) => s + c.votes, 0);
  candidates.forEach(c => {
    c.percentage = totalVotes > 0 ? +((c.votes / totalVotes) * 100).toFixed(2) : 0;
  });

  return {
    constituencyId,
    name:               meta.name,
    province:           meta.province,
    totalRegisteredVoters: meta.totalVoters,
    totalVotesCounted:  d.total_votes || totalVotes,
    percentCounted:     d.percent_counted || (totalVotes / meta.totalVoters * 100).toFixed(1),
    status:             d.status || 'counting',
    candidates,
    source:             'nepalvotes.live',
    scrapedAt:          new Date().toISOString(),
  };
}

// ─── Parse raw ECN HTML ───────────────────────────────────────────────────────
function parseECNHtml(html, constituencyId) {
  const $ = cheerio.load(html);
  const candidates = [];

  // ECN renders a results table — rows contain: rank, name, party, symbol, votes
  // The table ID changes between elections, so we search broadly
  $('table tr').each((i, row) => {
    const cells = $(row).find('td');
    if (cells.length < 3) return;

    const texts = cells.map((_, c) => $(c).text().trim()).get();

    // Heuristic: row with a numeric vote count somewhere
    const voteCell = texts.find(t => /^\d{1,6}$/.test(t.replace(/,/g, '')));
    if (!voteCell) return;

    const votes = parseInt(voteCell.replace(/,/g, ''));
    if (isNaN(votes) || votes === 0) return;

    // Best guess at name and party from adjacent cells
    const name  = texts[1] || texts[2] || 'Unknown';
    const party = texts[2] || texts[3] || 'Unknown';
    const meta  = getPartyMeta(party);

    candidates.push({ name, party, votes, color: meta.color, partyShort: meta.short });
  });

  if (candidates.length === 0) {
    throw new Error('Parsed HTML but found no candidate rows — counting may not have started');
  }

  candidates.sort((a, b) => b.votes - a.votes);
  const totalVotes = candidates.reduce((s, c) => s + c.votes, 0);
  candidates.forEach((c, i) => {
    c.rank       = i + 1;
    c.percentage = totalVotes > 0 ? +((c.votes / totalVotes) * 100).toFixed(2) : 0;
  });

  return { candidates, totalVotesCounted: totalVotes, source: 'ecn-direct', scrapedAt: new Date().toISOString() };
}

// ─── Main export: try methods in order ───────────────────────────────────────
async function scrapeConstituency(constituencyId, meta) {
  const errors = [];

  // 1. Try direct postback
  try {
    console.log(`[${meta.name}] Trying direct ECN postback...`);
    const raw = await scrapeViaPostback(constituencyId);
    return enrichResult(raw, meta);
  } catch (e) {
    errors.push(`PostBack: ${e.message}`);
    console.warn(`[${meta.name}] PostBack failed: ${e.message}`);
  }

  // 2. Try nepalvotes.live (fastest fallback)
  try {
    console.log(`[${meta.name}] Trying nepalvotes.live...`);
    const data = await scrapeViaNepalVotes(constituencyId, meta);
    return data;
  } catch (e) {
    errors.push(`NepalVotes: ${e.message}`);
    console.warn(`[${meta.name}] NepalVotes failed: ${e.message}`);
  }

  // 3. Try Puppeteer
  try {
    console.log(`[${meta.name}] Trying Puppeteer...`);
    const raw = await scrapeViaPuppeteer(constituencyId);
    return enrichResult(raw, meta);
  } catch (e) {
    errors.push(`Puppeteer: ${e.message}`);
    console.warn(`[${meta.name}] Puppeteer failed: ${e.message}`);
  }

  throw new Error(`All scrape methods failed:\n  ${errors.join('\n  ')}`);
}

function enrichResult(raw, meta) {
  return {
    constituencyId:        meta.id || '',
    name:                  meta.name,
    province:              meta.province,
    totalRegisteredVoters: meta.totalVoters,
    totalVotesCounted:     raw.totalVotesCounted || 0,
    percentCounted:        meta.totalVoters > 0
                             ? +((raw.totalVotesCounted / meta.totalVoters) * 100).toFixed(1)
                             : 0,
    status:                'counting',
    candidates:            raw.candidates || [],
    source:                raw.source,
    scrapedAt:             raw.scrapedAt,
  };
}

module.exports = { scrapeConstituency };
