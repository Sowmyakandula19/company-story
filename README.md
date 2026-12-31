# Filing Story

Turns a company's yearly filings into a report a business owner, CA or lawyer can scan quickly: summary figures, recommended next steps, revenue and profit charts, loans, a year-by-year timeline with filing references, and data-quality checks.

The bundled company and every figure in it are made up.

## Run

Needs Node 18 or newer. The app has no runtime dependencies and no build step.

    npm start        # http://localhost:8000

Opening index.html straight from disk will not work, because browsers block loading the data file that way.

To use another company, replace `data/filings.json` and reload.

## Test

    npm test                       # data logic, no install needed
    npm install                    # installs Playwright (development only)
    npx playwright install chromium
    npm run test:browser           # layout at 320, 390, 768 and 1366 px, interactions, error states

## Deploy

Publish `index.html`, `styles/`, `src/` and `data/` to any static host (GitHub Pages, Netlify, Vercel, Cloudflare Pages). No build command. Everything in `data/` is readable by anyone who can open the site, so do not publish real client data on a public host.

## Data format

    { "company": "Name", "note": "optional", "filings": [ { "id", "form", "filed", "financial_year", ... } ] }

| form | extra fields |
|---|---|
| Incorporation | capital_inr, directors[] |
| Accounts | unit (rupees, lakhs, crores), revenue, profit |
| Annual return | shareholders |
| Share allotment | shares, raised_inr |
| Loan registered / Loan repaid | lender, amount_inr |
| Director joined / Director left | name |

`filed` is YYYY-MM-DD or DD/MM/YYYY. `financial_year` (such as 2019-20) is required for Accounts and Annual return.

## Architecture

| File | Role |
|---|---|
| src/main.js | Load the file; loading, empty, invalid and failure states |
| src/validate.js | Limits, parsing and per-field checks |
| src/data.js | Reconciliation, problem detection, year model (no DOM) |
| src/recommend.js | Next steps derived from the model |
| src/format.js | Rupee, percentage and date formatting |
| src/ui.js, src/chart.js | DOM and SVG rendering; all text set as text, never HTML |
| scripts/serve.mjs | Local static server |

## Processing pipeline

1. Check size and JSON syntax, then the overall shape.
2. Check each filing. Entries without a usable id, form, date (or year, where needed) are skipped. Bad values inside a usable entry are blanked and reported.
3. Remove exact duplicates, then look for reused references and matching contents.
4. Group accounts by financial year. The latest filing applies and earlier ones stay visible.
5. Look for unit errors, coverage gaps, loan and director mismatches.
6. Build the year model, summary and recommendations.

Reported figures are never overwritten. A suggested correction is stored beside them and shown only when the reader asks for it.

## How problems are detected

| Problem | Rule | Treatment |
|---|---|---|
| Exact duplicate | Same id and content; date spelling ignored | Counted once |
| Conflicting reference | Same id, different content | Kept; conflicting accounts for one year give no figure |
| Possible duplicate | Same content, different id (non-accounts) | Both kept |
| Revision | Several filings for one year, different figures | Latest dated wins; same-day disagreement gives no figure |
| Unit error | Revenue about 20 times or more from the median of up to four nearest years, and another unit brings it within about 3 times | Suggested only |
| Loan | Same lender (case and spacing ignored), registered on or before repayment; exact amount first, then part payment | Unmatched repayments close nothing |
| Directors | Leaving while unlisted, joining twice, nobody left | Flagged |
| Coverage | Years with no accounts or return between the first and last covered year | "Not in this file" |

Unit suggestion confidence: **High** when the suggested value lies between the years either side, **Medium** when there are years on both sides but it does not, **Low** at either end of the series.

## Assumptions

- Financial year runs April to March; slash dates are day/month/year.
- A unit error affects revenue and profit alike.
- "Profit" is used as filed; the data does not say whether it is before or after tax.
- A loan repayment is applied to the oldest open loan that can take it.

## Limitations

- "Not in this file" never means "not filed". The app does not query any public register.
- No statutory deadlines are checked, so nothing is called late or non-compliant.
- Unit detection needs at least three years of revenue. It only considers rupees, lakhs and crores, and can miss errors or flag real jumps or collapses.
- Nothing after the last covered year is reported as missing.
- Limits: 2 MB file, 5,000 filings, 60-year span, amounts up to ₹10 lakh crore. Long lists are truncated on screen.
- Indian rupees and English only. One company per file.
- Browser tests run in Chromium only.
- Recommendations are rule-based checks, not legal, tax or investment advice.
"# company-story" 
"# company-story" 
"# company-story" 
