/* ------------------------------------------------------------------
   Strona ligi: pobranie terminarza i codzienne uzupełnianie godzin.

   Zmieniamy tylko termin istniejących meczów (dzień, godzina, "do potwierdzenia"). Nowych meczów, wyników,
   Złotego Kasku i kolejek nie ruszamy - to robi admin przyciskiem "Sprawdź na stronie ligi".
   Ręczna zmiana admina wygrywa, dopóki liga nie poda czegoś NOWEGO: przy meczu pamiętamy ostatni termin
   odczytany ze strony (leagueSeen) i reagujemy dopiero, gdy on się zmieni.
------------------------------------------------------------------- */
const { Match, AdminLog } = require('../models/Database');
const { LEAGUE_URL } = require('../config');
const Scraper = require('./scraper');
const { shortName: short } = require('./names');
const I = require('./importer');
const S = require('./scoring');
const X = require('./fixtures');

const HOUR = 3600 * 1000;
const leagueUrl = year => LEAGUE_URL.replace(/\{rok\}/g, String(year));
/** Domyślnie włączone, także w sezonach sprzed tej opcji. */
const syncEnabled = season => season.leagueSync !== false;

/** Strona ligi jako tekst. Kopia z podglądu wystarcza na zapis, więc zapisujemy dokładnie to, co admin widział. */
const pages = new Map(); // adres -> { at, text }
async function leagueText(year, fresh, fetcher = Scraper.fetchHtml) {
    const url = leagueUrl(year);
    const kept = pages.get(url);
    if (!fresh && kept && Date.now() - kept.at < 30 * 60 * 1000) return { url, text: kept.text };
    const text = I.htmlToLines(await fetcher(url)).join('\n');
    pages.set(url, { at: Date.now(), text });
    return { url, text };
}

const seenKey = m => `${new Date(m.matchDate).toISOString()}${m.timeTbc ? ' tbc' : ''}`;
const fmtWhen = (d, tbc) => new Date(d).toLocaleString('pl-PL', {
    timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', ...(tbc ? {} : { hour: '2-digit', minute: '2-digit' })
}) + (tbc ? ' (godz. do potw.)' : '');

/** Mecze, których termin może się jeszcze zmienić. */
const isOpen = m => !X.hasResult(m) && !m.voidPredictions && !m.isWalkover;

/** Czy już pora: raz na dobę, a gdy mecz jest w ciągu 2 dni albo ostatnia próba się nie udała - co 3 godziny. */
function syncDue(lastRun, matches, now) {
    if (!lastRun) return true;
    const soon = matches.some(m => { const t = new Date(m.matchDate).getTime(); return isOpen(m) && t > now && t - now < 48 * HOUR; });
    return now - new Date(lastRun.createdAt).getTime() >= (soon || !lastRun.ok ? 3 : 24) * HOUR - 5 * 60 * 1000;
}

/** Porównuje stronę ligi z terminarzem sezonu i poprawia terminy. Nie wysyła powiadomień - ślad zostaje w dzienniku zmian. */
async function syncSchedule(season, { now = Date.now(), fetcher } = {}) {
    const existing = await Match.find({ season: season.year });
    const open = existing.filter(isOpen);
    if (!open.length) return { ok: true, summary: 'Brak meczów czekających na termin.', changed: [], waiting: [] };

    const { text } = await leagueText(season.year, true, fetcher);
    const { matches: list } = I.parseSchedule(text, { year: season.year, teams: season.teams || [], aliases: S.mapToObject(season.teamAliases) });
    const pairs = X.pairWithExisting(existing, list);
    // Nowy układ strony albo inna liga: lepiej nic nie zmienić niż zmienić źle
    if (pairs.filter(([, cur]) => cur).length < Math.max(1, existing.length / 2)) {
        return { ok: false, summary: `Strona ligi wygląda inaczej niż zwykle (rozpoznano ${list.length} meczów) — nic nie zmieniono.`, changed: [], waiting: [] };
    }

    const lockMinutes = S.lockMinutesOf(season);
    const changed = [], waiting = [];
    for (const [m, cur] of pairs) {
        if (!cur || !isOpen(cur)) continue;
        const key = seenKey(m);
        if (cur.leagueSeen === key) continue;
        const first = !cur.leagueSeen;
        const c = X.compareWith(cur, m, lockMinutes);
        const name = `${short(cur.homeTeam)} – ${short(cur.awayTeam)}`;
        // Pierwsze spotkanie ze stroną: godzina potwierdzona wcześniej przez admina zostaje
        const adminHour = first && !cur.timeTbc && !cur.isPostponed && X.dayOf(cur.matchDate) === X.dayOf(m.matchDate);
        if (c.status === 'locked') { waiting.push(name); continue; } // typy są jawne - o nowym terminie decyduje admin
        if (!adminHour && (c.dateChanged || c.tbcChanged)) {
            const day = X.dayOf(m.matchDate);
            if (new Date(m.matchDate).getTime() < now && day !== X.dayOf(now)) { waiting.push(name); continue; }
            const was = fmtWhen(cur.matchDate, cur.timeTbc);
            // sam dzień bez godziny liga jeszcze doprecyzowuje; przeniesienie potwierdzonego meczu to przełożenie
            if (c.dateChanged) X.reschedule(cur, c.date, { lockMinutes, correction: !!cur.timeTbc });
            if (c.tbcChanged) cur.timeTbc = !!m.timeTbc;
            changed.push(`${name}: ${fmtWhen(cur.matchDate, cur.timeTbc)} (było ${was})`);
        }
        cur.leagueSeen = key;
        await cur.save();
    }

    if (changed.length) {
        await AdminLog.create({ action: 'league-sync', season: season.year, summary: `Strona ligi — nowe terminy (${changed.length}): ${changed.join('; ')}`.slice(0, 500) }).catch(() => {});
    }
    return {
        ok: true, changed, waiting,
        summary: (changed.length ? `Nowe terminy: ${changed.length}. ${changed.slice(0, 4).join('; ')}${changed.length > 4 ? '…' : ''}` : 'Terminy bez zmian.')
            + (waiting.length ? ` Po blokadzie, zdecyduj ręcznie: ${waiting.join(', ')}.` : '')
    };
}

module.exports = { leagueUrl, leagueText, syncSchedule, syncEnabled, syncDue };
