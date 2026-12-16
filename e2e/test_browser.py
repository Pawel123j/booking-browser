import re
import subprocess
import pytest
from pathlib import Path
from playwright.sync_api import expect
from browser_support import browser, static_site, application

REPO = Path(__file__).resolve().parents[1]

def test_booking_create_reschedule_backup_restore_cancel(tmp_path):
    with static_site(REPO / "_site") as url,browser() as b:
        page=b.new_page(viewport={'width':1280,'height':900})
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url)
        page.locator('.slot-chip:not([disabled])').first.click()
        page.locator('#nameInput').fill('Browser Customer')
        page.locator('#emailInput').fill('browser@example.test')
        page.locator('#phoneInput').fill('+48000000005')
        page.get_by_role('button',name='Zapisz rezerwację',exact=True).click()
        # Saving waits for the cross-tab lock, so wait for its confirmation.
        expect(page.locator('#bookingStatus')).to_contain_text('Gotowe')
        page.locator('#lookupEmailInput').fill('browser@example.test')
        page.locator('#loadMyBookingsBtn').click()
        expect(page.locator('.cancel-btn')).to_have_count(1)
        page.reload()
        page.locator('#lookupEmailInput').fill('browser@example.test')
        page.locator('#loadMyBookingsBtn').click()
        expect(page.locator('.cancel-btn')).to_have_count(1)
        page.on('dialog',lambda d:d.accept())
        page.locator('.reschedule-btn').click()
        page.locator('.day-column:not(.inactive-day) .slot-chip:not([disabled])').nth(1).click()
        page.locator('#bookBtn').click()
        expect(page.locator('#bookingStatus')).to_contain_text('została przełożona')
        page.locator('#loadMyBookingsBtn').click()
        expect(page.locator('.cancel-btn')).to_have_count(1)
        page.get_by_text('Narzędzia danych', exact=True).click()
        before_invalid_import = page.evaluate("localStorage.getItem('bookingflow-studio-v1')")
        invalid = tmp_path / 'invalid-booking.json'
        invalid.write_text('{"services":[null]}')
        page.locator('#importFileInput').set_input_files(invalid)
        expect(page.locator('#bookingStatus')).to_contain_text('Import odrzucony')
        assert page.evaluate("localStorage.getItem('bookingflow-studio-v1')") == before_invalid_import
        with page.expect_download() as backup:
            page.locator('#exportDataBtn').click()
        export = tmp_path / 'bookings.json'
        backup.value.save_as(export)
        page.locator('#resetDataBtn').click()
        page.locator('#lookupEmailInput').fill('browser@example.test')
        page.locator('#loadMyBookingsBtn').click()
        expect(page.locator('.cancel-btn')).to_have_count(0)
        page.locator('#importFileInput').set_input_files(export)
        expect(page.locator('#bookingStatus')).to_contain_text('Zaimportowałem')
        page.locator('#lookupEmailInput').fill('browser@example.test')
        page.locator('#loadMyBookingsBtn').click()
        expect(page.locator('.cancel-btn')).to_have_count(1)
        page.locator('.cancel-btn').click()
        expect(page.locator('.cancel-btn:not([disabled])')).to_have_count(0)
        assert not errors,errors


def test_storage_quota_keeps_booking_usable_in_memory():
    with static_site(REPO / "_site") as url, browser() as b:
        page=b.new_page(viewport={'width':390,'height':844})
        page.add_init_script("""(() => { const original = Storage.prototype.setItem; window.__restoreSetItem = () => { Storage.prototype.setItem = original; }; Storage.prototype.setItem = function(key, value) { if (key === 'bookingflow-studio-v1') throw new DOMException('Full', 'QuotaExceededError'); return original.call(this, key, value); }; })();""")
        page.goto(url)
        page.locator('.slot-chip:not([disabled])').first.click()
        page.locator('#nameInput').fill('Memory Customer')
        page.locator('#emailInput').fill('memory@example.test')
        page.locator('#phoneInput').fill('+48000000005')
        page.get_by_role('button',name='Zapisz rezerwację',exact=True).click()
        expect(page.locator('#storageStatus')).to_contain_text('Nie zapisano zmian')
        page.evaluate("window.__restoreSetItem()")
        page.get_by_role('button',name='Ponów zapis',exact=True).click()
        expect(page.locator('#storageStatus')).to_have_text('')
        assert page.evaluate("JSON.parse(localStorage.getItem('bookingflow-studio-v1')).appointments.some(item => item.customerEmail === 'memory@example.test')")


def test_accessibility_keyboard_tabs_and_mobile():
    from accessibility import assert_accessible
    with static_site(REPO / "_site") as url, browser() as b:
        page = b.new_page(viewport={'width':390, 'height':844})
        page.goto(url)
        page.screenshot(path=str(REPO / 'docs' / 'screenshots' / 'mobile.png'))
        assert_accessible(page, REPO, 'booking-light')
        page.locator('#tab-bookings').focus()
        page.keyboard.press('ArrowRight')
        expect(page.locator('#tab-ops')).to_be_focused()
        expect(page.locator('#tab-ops')).to_have_attribute('aria-selected', 'true')
        page.locator('#themeToggleBtn').focus()
        page.keyboard.press('Enter')
        assert_accessible(page, REPO, 'booking-dark')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

def test_pages_project_prefix_keeps_every_request_inside_it(tmp_path):
    # GitHub Pages serves this repository under /<repo>/, not at the site root.
    # The other scenarios serve _site at the root, where a root-absolute path
    # such as "/app.js" would still load, so mount the artifact under a prefix.
    (tmp_path / 'booking-browser').symlink_to(REPO / '_site', target_is_directory=True)
    with static_site(tmp_path) as url, browser() as b:
        page = b.new_page(viewport={'width': 1280, 'height': 900})
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        responses = []; page.on('response', lambda r: responses.append((r.status, r.url)))
        page.goto(url + '/booking-browser')  # typed without the trailing slash
        expect(page.locator('.slot-chip').first).to_be_visible()
        assert page.url == url + '/booking-browser/'
        assets = [(status, u) for status, u in responses if status != 301]
        assert assets and all(status == 200 for status, _ in assets), assets
        assert all(u.startswith(url + '/booking-browser/') for _, u in assets), assets
        assert {u.rsplit('/', 1)[-1] for _, u in assets} >= {'styles.css', 'app.js', 'dateUtils.js', 'storage.js', 'dataStore.js', 'availability.js'}
        assert not errors, errors


def test_two_tabs_booking_same_slot_at_once_keep_one_booking():
    # Both tabs of one browser profile share localStorage but run in separate
    # processes. Without a cross-tab lock both read the slot as free, both
    # report success and the later write silently drops the earlier booking.
    LOG = """(() => { window.__statuses = []; const node = document.getElementById('bookingStatus');
      new MutationObserver(() => window.__statuses.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true }); })()"""
    customers = [('Karta A', 'tab-a@example.test'), ('Karta B', 'tab-b@example.test')]
    with static_site(REPO / "_site") as url, browser() as b:
        context = b.new_context(viewport={'width': 1280, 'height': 900})
        tabs = [context.new_page(), context.new_page()]
        errors = []
        for tab in tabs:
            tab.on('pageerror', lambda e: errors.append(str(e)))
        tabs[0].goto(url)
        tabs[0].locator('.slot-chip:not([disabled])').first.wait_for()
        tabs[1].goto(url)  # opened after the first tab saved the shared seed
        for tab, (name, email) in zip(tabs, customers):
            tab.locator('.slot-chip:not([disabled]):visible').first.click()
            tab.locator('#nameInput').fill(name)
            tab.locator('#emailInput').fill(email)
            tab.locator('#phoneInput').fill('+48000000005')
            tab.evaluate(LOG)
        chosen = [tab.locator('#selectedSlotLabel').inner_text() for tab in tabs]
        assert chosen[0] == chosen[1] and chosen[0] != 'brak', chosen
        # Press "Zapisz rezerwację" in both tabs at the same wall-clock moment.
        moment = tabs[0].evaluate('Date.now() + 400')
        for tab in tabs:
            tab.evaluate("at => setTimeout(() => document.getElementById('bookBtn').click(), at - Date.now())", moment)
        for tab in tabs:
            tab.wait_for_function('window.__statuses.some(s => s.startsWith("Gotowe") || s.startsWith("Ktoś zgarnął"))')
        statuses = [tab.evaluate('window.__statuses') for tab in tabs]
        won = [any(s.startswith('Gotowe') for s in log) for log in statuses]
        assert won.count(True) == 1, statuses
        winner, loser = (0, 1) if won[0] else (1, 0)
        assert any(s.startswith('Ktoś zgarnął ten termin przed Tobą') for s in statuses[loser]), statuses

        def ours():
            data = tabs[0].evaluate("JSON.parse(localStorage.getItem('bookingflow-studio-v1'))")
            return [a for a in data['appointments'] if a['status'] == 'CONFIRMED' and a['customerEmail'].endswith('@example.test')]
        saved = ours()
        assert [a['customerEmail'] for a in saved] == [customers[winner][1]], saved

        # The losing tab keeps working: its selection is cleared and another
        # free slot can be booked.
        expect(tabs[loser].locator('#selectedSlotLabel')).to_have_text('brak')
        tabs[loser].locator('.slot-chip:not([disabled]):visible').first.click()
        assert tabs[loser].locator('#selectedSlotLabel').inner_text() != chosen[0]
        tabs[loser].locator('#bookBtn').click()
        expect(tabs[loser].locator('#bookingStatus')).to_contain_text('Gotowe')
        saved = ours()
        assert sorted(a['customerEmail'] for a in saved) == sorted(email for _, email in customers), saved
        assert len({a['startsAt'] for a in saved}) == 2, saved
        assert not errors, errors


def test_board_moves_to_a_day_with_free_slots_once_the_shown_day_is_full():
    # Regression (main CI 2026-12-15): after the shown day lost its last free
    # slot, the board stayed on that day and showed only taken slots, so the
    # next booking had nothing to click. Book out the shown day and check that
    # the board switches to a day that still has a free slot.
    with static_site(REPO / "_site") as url, browser() as b:
        page = b.new_page(viewport={'width': 1280, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        free = page.locator('.day-column:not(.inactive-day) .slot-chip:not([disabled])')
        free.first.wait_for()
        first_day = page.locator('#daySelect').input_value()
        for i in range(60):
            if page.locator('#daySelect').input_value() != first_day:
                break
            free.first.click()
            page.locator('#nameInput').fill(f'Pełny dzień {i}')
            page.locator('#emailInput').fill(f'full-day-{i}@example.test')
            page.locator('#phoneInput').fill('+48000000005')
            page.locator('#bookBtn').click()
            expect(page.locator('#bookingStatus')).to_contain_text('Gotowe')
            expect(page.locator('#selectedSlotLabel')).to_have_text('brak')
        assert page.locator('#daySelect').input_value() != first_day
        expect(free.first).to_be_visible()
        assert not errors, errors
