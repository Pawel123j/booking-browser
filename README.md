# BookingFlow Studio

BookingFlow is a browser demo for choosing an appointment time, booking it, and managing a local waiting list. It is a single-user portfolio project: there is no server, account system, or real email delivery. Data stays in this browser's `localStorage`.

## Try the demo

Serve the repository over HTTP because the app uses ES modules:

```bash
npm ci
npm run build
python -m http.server 8000 --directory _site
```

Use Node.js 24.16 or later and Python 3 for the commands above. Open http://localhost:8000. Pick a service and specialist, choose a day and available time, then enter the demo customer's details. Use **Moje rezerwacje** to find a booking by email and cancel or reschedule it. Other tabs show the waiting list, simulated outbox, and operational metrics.

GitHub Pages serves this project under `/booking-browser/`, not at the site root, so every asset path is relative. To preview it under the same prefix:

```bash
mkdir -p .pages-preview && ln -sfn ../_site .pages-preview/booking-browser
python -m http.server 8000 --directory .pages-preview
```

Then open http://localhost:8000/booking-browser/.

![BookingFlow mobile booking flow](docs/screenshots/mobile.png)

The screenshot is captured from the running app at a 390 × 844 viewport by the browser regression suite.

## What it demonstrates

- Time-zone-aware availability with working hours, breaks, appointment buffers, and conflict checks. The selected date range names calendar days in the specialist's time zone, whatever the browser's zone, so a range ending on the last day of a month never shows the next month's first day. A visit plus its buffer is end-exclusive: the next slot may start at exactly the minute the buffer ends, but not one minute earlier.
- Booking, rescheduling, cancellation, and wait-list promotion, with email represented by a local outbox. A time freed by a cancellation or by moving a visit to another time goes to the oldest waiting entry for the same service and specialist whose date range has a free time; that customer gets a confirmed visit and an outbox message. One customer can wait only once for the same service and specialist; a second **Dodaj do listy oczekujących** says so instead of adding a duplicate. A chosen time stays selected only while it is still listed for the shown dates and filters; changing the date range away from it, or the time passing, clears it, and saving re-checks it first.
- Visit times are named in the specialist's time zone everywhere: on the slot board, in **Moje rezerwacje** (labelled with the zone, for example `(Europe/Warsaw)`) and in every outbox message. A customer whose browser runs in New York sees and receives 09:00 Warsaw time, not 03:00. Rescheduling opens the date range on the visit's day in the specialist's zone, also from a browser zone that is already on the next day.
- Two tabs of the same browser profile cannot book the same time, cancel the same visit twice, move a visit that the other tab cancelled, or add the same wait-list entry twice. Booking, rescheduling, cancelling and joining the wait list run under one exclusive [Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) shared by every tab of the site, so the read-check-write of the shared `localStorage` record runs in one tab at a time. When both tabs press **Zapisz rezerwację** at the same moment, one booking is saved; the other tab says the time was just taken, clears its choice and lets you pick another. Browsers without Web Locks keep the earlier unlocked behaviour.
- JSON backup and restore. Imports are checked for supported schema versions, valid records, dates, IDs, and service/specialist references before they can replace the current state.
- Storage recovery. When storage is blocked or full, the app keeps working in the current tab and displays that changes are temporary. A damaged saved value is never replaced by ordinary edits. Explicit recovery saves a byte-for-byte copy under a separate recovery key before replacing the active value. A changed value from another tab or a failed backup blocks recovery. Export session changes before closing the tab.
- Keyboard-accessible tabs, responsive layouts, and light/dark themes. Choosing a time with the keyboard never leaves focus on the page body: on screens up to 900 px wide it moves to the booking summary, so the next Tab reaches the name field; on wider screens it stays on the chosen time.

## Checks

```bash
npm test
npm audit
npm run build
node --check app.js
```

The unit tests cover date/time-zone helpers (including missing and repeated daylight-saving hours), slot generation, nested import validation, quota failures and preservation of corrupt storage. The browser suite serves the exact `_site` directory used by the Pages workflow and creates and reschedules a booking, tests invalid import preservation and quota recovery, checks keyboard tabs and mobile overflow, runs axe on the booking screen, loads the site under the `/booking-browser/` prefix used by GitHub Pages, and presses **Zapisz rezerwację** in two tabs at the same moment for the same time.

`e2e/test_flows.py` runs the booking life cycle on small synthetic datasets (one specialist, a few one-hour slots a week ahead, `example.test` addresses), so every expected visit, wait-list status and outbox message is known in advance:

| Scenario | Expected result |
| --- | --- |
| Full day, customer joins the wait list, then a visit is cancelled | One wait-list entry (a second press is refused), the freed time becomes the waiting customer's confirmed visit, outbox: join → cancellation → promotion |
| A visit is moved to another day while someone waits | The old time goes to the waiting customer |
| Browser in `America/New_York`, specialist in `Europe/Warsaw` | Slots, **Moje rezerwacje** and both e-mails show 09:00 with the Warsaw zone; the visit stores the customer's zone |
| Browser in `Pacific/Auckland`, visit at 13:00 Warsaw | Rescheduling opens on the visit's Warsaw day and can move it to 12:00 that day |
| Two tabs cancel the same visit at the same moment | One cancellation, one promotion, two outbox messages |
| One tab is moving a visit that the other tab cancels | The move is refused and the visit stays cancelled |
| Two tabs join the wait list at the same moment | One entry |

```bash
python -m venv .venv-e2e
. .venv-e2e/bin/activate
python -m pip install -r e2e/requirements.txt
python -m playwright install chromium
python -m pytest -q e2e
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if Chromium is installed outside Playwright's browser directory.

Chromium's sandbox stays enabled. CI uses the Ubuntu runner's system Chrome;
local containers must permit its sandbox and loopback server to start.

Validation on 2026-12-15 from a fresh clone: `npm ci`, 83 unit tests, the static
build, `node --check app.js` and 12 browser scenarios on `_site` (three runs in a
row, including the Pages prefix check) passed with Node 22.23 and system Chrome (CI uses Node 24). The five new
scenarios for the wait list, moving a visit, time zones and the duplicate wait-list
entry failed on the previous `main` before the fixes in the same change. CI runs
the browser scenarios with the Chromium sandbox enabled. On Node older than
24.16, `npm ci` only warns (`EBADENGINE`), so check `node --version` first.
The dependency audit reported zero findings. CI also checks all dependency
advisories, JavaScript syntax, CodeQL security queries and Git history secrets.
Remote check results must be verified on the final PR commit before merging.

## Data and deployment limits

Local email lookup is a convenience for this demo, not identity verification. Do not enter real customer information. The demo records use reserved `example.com`/`example.test` addresses and phone numbers starting with `+48 000`, which cannot be assigned in Poland. On GitHub Pages every project site of the same account shares the `<account>.github.io` origin and therefore the same `localStorage`; any page published there can read this demo's saved data. Nothing is sent to a server; the outbox and JSON export stay in the browser and in files you download. Clearing browser storage removes bookings; a successful JSON export is the portable backup. The repository includes a GitHub Pages workflow, but no hosted deployment is verified here.

## Main files

`app.js` connects the screens and actions, `storage.js` manages persistence and recovery, `dataStore.js` validates stored and imported data, `availability.js` computes slots, and `dateUtils.js` handles date and time-zone operations. The pure modules have focused Vitest coverage; DOM behavior is exercised with Playwright.
