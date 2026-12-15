"""Browser scenarios for the booking life cycle on small synthetic datasets.

Each test seeds localStorage with one service and one specialist whose working
hours hold only a few one-hour slots, so every slot, waiting entry and e-mail
in the outbox is known in advance. Dates are computed from today so the slots
are always in the future; all customer data uses example.test addresses.
"""
import json
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from playwright.sync_api import expect
from browser_support import browser, static_site
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]

KEY = 'bookingflow-studio-v1'
WARSAW = ZoneInfo('Europe/Warsaw')
# Two weekdays a week ahead: day one holds the booked slots, day two is where
# a visit can be moved to.
DAY1 = date.today() + timedelta(days=7)
DAY2 = DAY1 + timedelta(days=1)


def iso(day, hhmm, zone=WARSAW):
    hour, minute = map(int, hhmm.split(':'))
    instant = datetime.combine(day, time(hour, minute), zone).astimezone(timezone.utc)
    return instant.strftime('%Y-%m-%dT%H:%M:%S.000Z')


def weekday(day):
    return day.isoweekday() % 7  # JavaScript numbering, Sunday = 0


def appointment(ident, email, day, hhmm, status='CONFIRMED'):
    start = iso(day, hhmm)
    end = iso(day, f'{int(hhmm[:2]) + 1:02d}{hhmm[2:]}')
    return {
        'id': ident, 'resourceId': 1, 'serviceId': 1, 'status': status,
        'customerName': ident.title(), 'customerEmail': email, 'phone': '+48 000 000 009',
        'notesCustomer': '', 'priority': 'normal', 'createdAt': '2026-11-19T10:00:00.000Z',
        'startsAt': start, 'endsAt': end, 'occupancyEndsAt': end,
        'referenceCode': f'BK-{ident.upper()}', 'resourceName': 'Specjalista Testowy',
        'serviceName': 'Wizyta testowa', 'clientTimeZone': 'Europe/Warsaw',
    }


def dataset(appointments=(), waitlist=(), hours=(('09:00', '11:00'),)):
    windows = [list(window) for window in hours]
    return {
        'schemaVersion': 1,
        'services': [{'id': 1, 'name': 'Wizyta testowa', 'category': 'Test', 'durationMinutes': 60,
                      'slotStepMinutes': 60, 'bufferAfterMinutes': 0, 'price': 1}],
        'resources': [{'id': 1, 'name': 'Specjalista Testowy', 'role': 'Test', 'locationName': 'Pokój 1',
                       'notes': '', 'timeZone': 'Europe/Warsaw',
                       'weeklyHours': {str(weekday(DAY1)): windows, str(weekday(DAY2)): windows},
                       'breakHours': {}, 'blackoutDates': []}],
        'appointments': list(appointments),
        'waitlist': list(waitlist),
        'mailbox': [],
    }


def waiting(ident, email, first=DAY1, last=DAY1):
    return {'id': ident, 'resourceId': 1, 'serviceId': 1, 'status': 'WAITING', 'customerName': ident.title(),
            'customerEmail': email, 'phone': '', 'notesCustomer': '', 'priority': 'normal',
            'createdAt': '2026-11-19T11:00:00.000Z', 'desiredFrom': first.isoformat(), 'desiredTo': last.isoformat()}


def open_seeded(page, url, data):
    page.on('dialog', lambda d: d.accept())
    page.goto(url)
    page.evaluate('([key, value]) => localStorage.setItem(key, value)', [KEY, json.dumps(data)])
    page.reload()


def show_days(page, first=DAY1, last=DAY2):
    page.locator('#fromInput').fill(first.isoformat())
    page.locator('#toInput').fill(last.isoformat())
    page.locator('#loadSlotsBtn').click()


def saved(page):
    return page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}'))")


def lookup(page, email):
    page.locator('#lookupEmailInput').fill(email)
    page.locator('#loadMyBookingsBtn').click()


def chip(page, day, hhmm):
    return page.locator(f'.day-column[data-day="{day.isoformat()}"] .slot-chip', has_text=hhmm)


def fill_customer(page, name, email):
    page.locator('#nameInput').fill(name)
    page.locator('#emailInput').fill(email)
    page.locator('#phoneInput').fill('+48000000005')


def summary(data):
    return sorted(f"{a['customerEmail']}:{a['status']}:{a['startsAt']}" for a in data['appointments'])


def test_full_day_wait_list_then_cancellation_promotes_the_waiting_customer():
    full = dataset([appointment('first', 'first@example.test', DAY1, '09:00'),
                    appointment('second', 'second@example.test', DAY1, '10:00')])
    with static_site(REPO / '_site') as url, browser() as b:
        page = b.new_page(viewport={'width': 1280, 'height': 900})
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(page, url, full)
        show_days(page, DAY1, DAY1)
        expect(page.locator('.day-column .slot-chip:not([disabled])')).to_have_count(0)

        fill_customer(page, 'Czeka Ktoś', 'waiting@example.test')
        page.locator('#waitlistBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('listy oczekujących')
        # A second press for the same customer, service and specialist does not
        # put them in the queue twice.
        page.locator('#waitlistBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('już czeka')
        assert [w['status'] for w in saved(page)['waitlist']] == ['WAITING']

        lookup(page, 'second@example.test')
        page.locator('.cancel-btn:not([disabled])').click()
        expect(page.locator('#bookingStatus')).to_contain_text('Anulowano BK-SECOND')
        data = saved(page)
        assert summary(data) == sorted([
            f"first@example.test:CONFIRMED:{iso(DAY1, '09:00')}",
            f"second@example.test:CANCELLED:{iso(DAY1, '10:00')}",
            f"waiting@example.test:CONFIRMED:{iso(DAY1, '10:00')}",
        ])
        assert [w['status'] for w in data['waitlist']] == ['PROMOTED']
        assert [(m['to'], m['subject']) for m in data['mailbox']] == [
            ('waiting@example.test', 'Dodanie do listy oczekujących'),
            ('second@example.test', 'Anulowanie rezerwacji'),
            ('waiting@example.test', 'Zwolnił się termin z listy oczekujących'),
        ]
        # The freed slot went to the waiting customer, so it stays taken.
        expect(chip(page, DAY1, '10:00')).to_be_disabled()
        lookup(page, 'waiting@example.test')
        expect(page.locator('#appointmentsContainer .appointment-status')).to_have_text(['CONFIRMED'])
        assert not errors, errors


def test_moving_a_visit_to_another_day_hands_the_freed_slot_to_the_wait_list():
    data = dataset([appointment('first', 'first@example.test', DAY1, '09:00'),
                    appointment('second', 'second@example.test', DAY1, '10:00')],
                   [waiting('queued', 'queued@example.test')])
    with static_site(REPO / '_site') as url, browser() as b:
        page = b.new_page(viewport={'width': 1280, 'height': 900})
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(page, url, data)
        lookup(page, 'first@example.test')
        page.locator('.reschedule-btn').click()
        expect(page.locator('#bookingModeBadge')).to_have_text('Tryb przełożenia')
        page.locator('#daySelect').select_option(DAY2.isoformat())
        chip(page, DAY2, '09:00').click()
        page.locator('#bookBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('BK-FIRST została przełożona')
        after = saved(page)
        assert summary(after) == sorted([
            f"first@example.test:CONFIRMED:{iso(DAY2, '09:00')}",
            f"second@example.test:CONFIRMED:{iso(DAY1, '10:00')}",
            f"queued@example.test:CONFIRMED:{iso(DAY1, '09:00')}",
        ])
        assert [w['status'] for w in after['waitlist']] == ['PROMOTED']
        assert [(m['to'], m['subject']) for m in after['mailbox']] == [
            ('first@example.test', 'Zmiana terminu wizyty'),
            ('queued@example.test', 'Zwolnił się termin z listy oczekujących'),
        ]
        assert not errors, errors


def test_times_use_the_specialists_zone_for_a_customer_in_another_zone():
    # The browser runs in New York (UTC-5 in winter, UTC-4 in summer); the
    # specialist works in Warsaw. Every time shown or mailed is the Warsaw
    # time, labelled with that zone, never the browser's own clock time.
    with static_site(REPO / '_site') as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='America/New_York')
        page = context.new_page()
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(page, url, dataset())
        expect(page.locator('#clientTimeZoneBadge')).to_have_text('Twoja strefa: America/New_York')
        show_days(page, DAY1, DAY1)
        expect(page.locator('.day-column .slot-chip .slot-time')).to_have_text([
            # Warsaw is UTC+1 in winter and UTC+2 in summer.
            f"09:00 GMT{'+1' if iso(DAY1, '09:00')[11:13] == '08' else '+2'}",
            f"10:00 GMT{'+1' if iso(DAY1, '09:00')[11:13] == '08' else '+2'}",
        ])
        chip(page, DAY1, '09:00').click()
        expect(page.locator('#selectedSlotLabel')).to_contain_text('09:00')
        fill_customer(page, 'Klient Zza Oceanu', 'ny@example.test')
        page.locator('#bookBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('Gotowe')
        booked = saved(page)['appointments'][0]
        assert booked['startsAt'] == iso(DAY1, '09:00')
        assert booked['clientTimeZone'] == 'America/New_York'

        lookup(page, 'ny@example.test')
        meta = page.locator('#appointmentsContainer .appointment-meta')
        expect(meta).to_contain_text('09:00')
        expect(meta).to_contain_text('10:00')
        expect(meta).to_contain_text('Europe/Warsaw')
        page.locator('.cancel-btn:not([disabled])').click()
        expect(page.locator('#bookingStatus')).to_contain_text('Anulowano')
        mails = saved(page)['mailbox']
        assert [m['subject'] for m in mails] == ['Potwierdzenie rezerwacji', 'Anulowanie rezerwacji']
        for mail in mails:
            assert '09:00' in mail['body'] and 'Europe/Warsaw' in mail['body'], mail['body']
        assert not errors, errors


def test_rescheduling_from_a_zone_ahead_of_the_specialist_keeps_the_visit_day():
    # 13:00 in Warsaw is already the next calendar day in Auckland. The date
    # range opened for rescheduling names Warsaw days, so it must start on the
    # visit's Warsaw day, where the other free times of that day are offered.
    data = dataset([appointment('late', 'late@example.test', DAY1, '13:00')], hours=(('12:00', '14:00'),))
    with static_site(REPO / '_site') as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Pacific/Auckland')
        page = context.new_page()
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(page, url, data)
        lookup(page, 'late@example.test')
        page.locator('.reschedule-btn').click()
        expect(page.locator('#fromInput')).to_have_value(DAY1.isoformat())
        chip(page, DAY1, '12:00').click()
        page.locator('#bookBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('została przełożona')
        assert summary(saved(page)) == [f"late@example.test:CONFIRMED:{iso(DAY1, '12:00')}"]
        assert not errors, errors


def at_same_moment(tabs, script):
    moment = tabs[0].evaluate('Date.now() + 400')
    for tab in tabs:
        tab.evaluate(f'at => setTimeout(() => {{ {script} }}, at - Date.now())', moment)


def test_two_tabs_cancelling_the_same_visit_cancel_and_promote_once():
    data = dataset([appointment('first', 'first@example.test', DAY1, '09:00'),
                    appointment('second', 'second@example.test', DAY1, '10:00')],
                   [waiting('queued', 'queued@example.test')])
    with static_site(REPO / '_site') as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900})
        tabs = [context.new_page(), context.new_page()]
        errors = []
        for tab in tabs:
            tab.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(tabs[0], url, data)
        tabs[1].goto(url)
        for tab in tabs:
            lookup(tab, 'second@example.test')
            expect(tab.locator('.cancel-btn:not([disabled])')).to_have_count(1)
        at_same_moment(tabs, "document.querySelector('.cancel-btn:not([disabled])')?.click()")
        for tab in tabs:
            expect(tab.locator('.cancel-btn:not([disabled])')).to_have_count(0)
        after = saved(tabs[0])
        assert summary(after) == sorted([
            f"first@example.test:CONFIRMED:{iso(DAY1, '09:00')}",
            f"second@example.test:CANCELLED:{iso(DAY1, '10:00')}",
            f"queued@example.test:CONFIRMED:{iso(DAY1, '10:00')}",
        ])
        assert [m['subject'] for m in after['mailbox']] == [
            'Anulowanie rezerwacji', 'Zwolnił się termin z listy oczekujących']
        assert not errors, errors


def test_a_visit_cancelled_in_another_tab_cannot_be_moved_back_to_life():
    data = dataset([appointment('first', 'first@example.test', DAY1, '09:00')])
    with static_site(REPO / '_site') as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900})
        mover, canceller = context.new_page(), context.new_page()
        errors = []
        for tab in (mover, canceller):
            tab.on('pageerror', lambda e: errors.append(str(e)))
        open_seeded(mover, url, data)
        canceller.goto(url)
        lookup(mover, 'first@example.test')
        mover.locator('.reschedule-btn').click()
        mover.locator('#daySelect').select_option(DAY2.isoformat())
        chip(mover, DAY2, '10:00').click()

        lookup(canceller, 'first@example.test')
        canceller.locator('.cancel-btn:not([disabled])').click()
        expect(canceller.locator('#bookingStatus')).to_contain_text('Anulowano BK-FIRST')

        mover.locator('#bookBtn').click()
        expect(mover.locator('#bookingStatus')).to_contain_text('Nie udało się znaleźć aktywnej rezerwacji')
        expect(mover.locator('#bookingModeBadge')).to_have_text('Nowa rezerwacja')
        assert summary(saved(mover)) == [f"first@example.test:CANCELLED:{iso(DAY1, '09:00')}"]
        assert not errors, errors


def test_two_tabs_joining_the_wait_list_at_once_add_one_entry():
    full = dataset([appointment('first', 'first@example.test', DAY1, '09:00'),
                    appointment('second', 'second@example.test', DAY1, '10:00')])
    with static_site(REPO / '_site') as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900})
        tabs = [context.new_page(), context.new_page()]
        open_seeded(tabs[0], url, full)
        tabs[1].goto(url)
        for tab in tabs:
            show_days(tab, DAY1, DAY1)
            fill_customer(tab, 'Czeka Ktoś', 'waiting@example.test')
        at_same_moment(tabs, "document.getElementById('waitlistBtn').click()")
        for tab in tabs:
            tab.wait_for_function("/listy oczekujących|już czeka/.test(document.getElementById('bookingStatus').textContent)")
        assert [w['customerEmail'] for w in saved(tabs[0])['waitlist']] == ['waiting@example.test']
