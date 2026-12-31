/* ------------------------------------------------------------------
   "Gotowość sezonu": lista kontrolna, którą admin widzi w panelu przed startem (i w trakcie) sezonu.
   Każdy punkt sprawdza dane w bazie, więc działa tak samo dla każdego roku i liczby drużyn.
   state: ok | warn (warto sprawdzić) | todo (bez tego sezon nie ruszy poprawnie) | info
   go: adres w panelu, gdzie to załatwić
------------------------------------------------------------------- */
const { Season, Match, Player, Prediction, LongTerm, PushSubscription } = require('../models/Database');
const S = require('./scoring');
const F = require('./format');
const push = require('./push');
const { sourceUrls } = require('./scraper');
const { syncEnabled } = require('./league');
const { presetYears } = require('./importer');
const { hasResult } = require('./fixtures');

const DAY = 24 * 3600 * 1000;
/** Odmiana po liczbie: 1 mecz, 3 mecze, 5 meczów. */
const plural = (n, one, few, many) => (n === 1 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? few : many);
const listRounds = r => (r.length > 6 ? `${r.slice(0, 6).join(', ')} i ${r.length - 6} ${plural(r.length - 6, 'inna', 'inne', 'innych')}` : r.join(', '));

async function seasonReadiness(season, now = Date.now()) {
    const y = season.year;
    const [matches, players, longTerms, playerSubs, adminSubs, seasons, preds] = await Promise.all([
        Match.find({ season: y }).lean(),
        Player.find({ seasons: y, isActive: true }).lean(),
        LongTerm.find({ season: y }).lean(),
        PushSubscription.find({ nickname: { $ne: null } }).lean(),
        PushSubscription.countDocuments({ isAdmin: true }),
        Season.find().lean(),
        Prediction.find().select('season nickname matchId').lean()
    ]);
    const items = [];
    const add = (id, state, title, detail, go) => items.push({ id, state, title, detail, go });
    const fmt = F.formatOf(season);
    const teams = season.teams || [];
    const lockMinutes = S.lockMinutesOf(season);
    const open = matches.filter(m => !hasResult(m) && !m.voidPredictions);
    const started = matches.some(m => hasResult(m) || (!m.isPostponed && new Date(m.matchDate).getTime() <= now));

    /* --- poprzedni sezon i aktywacja --- */
    const unfinished = seasons.filter(s => s.year < y && !s.isFinished);
    if (unfinished.length) {
        add('previous', 'warn', `Sezon ${unfinished.map(s => s.year).join(', ')} nie jest zamknięty`,
            'Rozlicz typy sezonowe i ogłoś Mistrza Typera — dopiero wtedy sezon trafi do archiwum i galerii mistrzów.', 'sezon/koniec');
    }
    if (season.isFinished) add('active', 'info', 'Sezon jest w archiwum', 'Gracze nie mogą już typować.', 'sezon/sezony');
    else if (season.isActive) add('active', 'ok', 'Sezon jest aktywny', 'Gracze widzą go na stronie głównej i w swoich panelach.', 'sezon/sezony');
    else add('active', started ? 'todo' : 'warn', 'Sezon nie jest jeszcze aktywny', 'Gdy terminarz i gracze będą gotowi, ustaw go jako aktywny.', 'sezon/sezony');

    /* --- drużyny i terminarz --- */
    if (teams.length < 4) add('teams', 'todo', 'Brak listy drużyn', 'Wgraj terminarz (drużyny dopiszą się same) albo wpisz je przy tworzeniu sezonu.', 'sezon/terminarz');
    else if (teams.length % 2) add('teams', 'warn', `Nieparzysta liczba drużyn (${teams.length})`, 'Sprawdź, czy na liście nie ma dwóch wersji nazwy tego samego klubu.', 'sezon/zasady');
    else add('teams', 'ok', `${teams.length} drużyn`, teams.join(', '), 'sezon/zasady');

    if (!matches.length) {
        const preset = presetYears().includes(y);
        add('schedule', 'todo', 'Brak terminarza', preset ? `Gotowy terminarz ${y} jest w aplikacji — wczytasz go jednym przyciskiem.` : 'Wklej terminarz ze strony ligi albo wygeneruj kolejki.', 'sezon/terminarz');
    } else {
        const audit = F.auditFixtures(matches, teams, fmt.regularRounds);
        const faults = [
            audit.missing.length ? `brakuje ${audit.missing.length} ${plural(audit.missing.length, 'meczu', 'meczów', 'meczów')} (np. ${audit.missing[0].join(' – ')})` : '',
            audit.doubled.length ? `powtórzone pary: ${audit.doubled.length} (np. ${audit.doubled[0].join(' – ')})` : '',
            audit.clashes.length ? `drużyna dwa razy w jednej kolejce: ${audit.clashes.slice(0, 3).map(c => `${c.team} (R${c.round})`).join(', ')}` : ''
        ].filter(Boolean);
        if (faults.length) add('schedule', 'warn', `Terminarz wymaga sprawdzenia (${audit.regular} z ${audit.expected} meczów)`, `W rundzie zasadniczej ${faults.join('; ')}.`, 'sezon/terminarz');
        else add('schedule', 'ok', `Terminarz kompletny: ${audit.regular} meczów w ${audit.rounds.length} kolejkach`, 'Każda para gra raz u siebie i raz na wyjeździe.', 'mecze');

        const wrongYear = matches.filter(m => new Date(m.matchDate).getFullYear() !== y);
        if (wrongYear.length) add('year', 'todo', `${wrongYear.length} ${plural(wrongYear.length, 'mecz ma', 'mecze mają', 'meczów ma')} datę spoza roku ${y}`, `Kolejki: ${listRounds([...new Set(wrongYear.map(m => m.round))])}.`, `mecze/${wrongYear[0].round}`);

        const tbc = open.filter(m => m.timeTbc && !m.isPostponed);
        if (tbc.length) {
            const next = tbc.map(m => new Date(m.matchDate).getTime()).filter(t => t > now).sort((a, b) => a - b)[0];
            const auto = syncEnabled(season);
            const soon = next && next - now < (auto ? 3 : 14) * DAY;
            const first = tbc.slice().sort((a, b) => new Date(a.matchDate) - new Date(b.matchDate))[0];
            add('hours', soon ? 'todo' : 'info', `Godziny do potwierdzenia: ${tbc.length} ${plural(tbc.length, 'mecz', 'mecze', 'meczów')}`,
                auto && !soon ? 'Nic nie musisz robić: aplikacja codziennie sprawdza stronę ligi i sama wpisze godziny.'
                    : auto ? `Mecz jest za mniej niż 3 dni, a strona ligi wciąż nie ma godziny. Wpisz ją ręcznie: Mecze → kolejka ${first.round}.`
                    : soon ? `Najbliższy taki mecz jest za mniej niż 2 tygodnie. Użyj „Sprawdź na stronie ligi” albo wpisz godziny ręcznie: Mecze → kolejka ${first.round}.` : 'Liga podaje je zwykle na kilka tygodni przed kolejką — pobierzesz je przyciskiem „Sprawdź na stronie ligi”. Do tego czasu blokada liczy się od najwcześniejszej godziny dnia.', 'sezon/terminarz');
        } else add('hours', 'ok', 'Godziny meczów potwierdzone', '', 'mecze');

        const rounds = [...new Set(matches.map(m => Number(m.round)))].sort((a, b) => a - b);
        const kaskOf = r => matches.filter(m => Number(m.round) === r && m.isMatchOfTheRound).length;
        const upcoming = rounds.filter(r => matches.filter(m => Number(m.round) === r).every(m => !S.isLocked(m, lockMinutes, now)));
        const noKask = upcoming.filter(r => !kaskOf(r)), manyKask = rounds.filter(r => kaskOf(r) > 1);
        if (noKask.length) add('kask', 'warn', `Brak Złotego Kasku w ${noKask.length} ${plural(noKask.length, 'kolejce', 'kolejkach', 'kolejkach')}`, `Kolejki: ${listRounds(noKask)}. Możesz wybrać mecze automatycznie.`, 'sezon/terminarz');
        else if (manyKask.length) add('kask', 'info', `Więcej niż jeden Złoty Kask w kolejkach: ${listRounds(manyKask)}`, 'Jeśli tak ma być — w porządku.', `mecze/${manyKask[0]}`);
        else add('kask', 'ok', 'Złoty Kask wybrany w każdej kolejce', '', 'mecze');
    }

    /* --- faza finałowa --- */
    if (!fmt.finalRounds.length) add('format', 'warn', 'Brak nazw rund fazy finałowej', 'Bez nich mecze play-off wliczyłyby się do tabeli ligi.', 'sezon/zasady');
    else if (fmt.firstFinal <= fmt.expectedRegular && teams.length >= 4) {
        add('format', 'warn', 'Nazwy rund nie pasują do liczby drużyn', `Przy ${teams.length} drużynach runda zasadnicza ma ${fmt.expectedRegular} kolejek, a faza finałowa zaczyna się od rundy ${fmt.firstFinal}.`, 'sezon/zasady');
    } else add('format', 'ok', `Faza finałowa od rundy ${fmt.firstFinal}`, 'Te rundy nie wliczają się do tabeli ligi.', 'sezon/zasady');

    /* --- gracze i typy sezonowe --- */
    if (!players.length) add('players', 'todo', 'Brak graczy w sezonie', 'Dodaj nowych albo przepisz graczy z poprzedniego sezonu.', 'gracze');
    else {
        const never = players.filter(p => !p.lastSeenAt);
        add('players', 'ok', `${players.length} ${plural(players.length, 'gracz', 'graczy', 'graczy')} w sezonie`, never.length ? `Nie otworzyli jeszcze swojego linku: ${never.map(p => p.nickname).join(', ')}.` : 'Wszyscy otworzyli już swój link.', 'gracze');
        const ltLock = S.longTermLockAt(matches, lockMinutes);
        if (ltLock && ltLock > now) {
            const full = new Set(longTerms.filter(l => l.champion && l.bronze && l.relegation).map(l => l.nickname));
            const lack = players.filter(p => !full.has(p.nickname)).map(p => p.nickname);
            const near = ltLock - now < 7 * DAY;
            add('longterm', lack.length ? (near ? 'warn' : 'info') : 'ok', lack.length ? `Typy sezonowe: ${players.length - lack.length} z ${players.length}` : 'Wszyscy oddali typy sezonowe',
                lack.length ? `Brakuje: ${lack.join(', ')}.` : '', 'gracze');
        }
    }
    if (lockMinutes >= 12 * 60 && !started) add('lock', 'info', `Blokada typów ${Math.round(lockMinutes / 60)} h przed meczem`, 'Tak było w starej wersji. Nowe sezony mają zwykle 1 minutę.', 'sezon/zasady');

    /* --- automaty --- */
    const urls = sourceUrls(season);
    {
        const old = urls.filter(u => { const years = u.match(/20\d\d/g); return years && !years.includes(String(y)); });
        if (old.length) add('scraper', 'warn', 'Źródło wyników wskazuje na inny rok', `${old[0]} — wpisz w adresie {rok}, a będzie działał w każdym sezonie.`, 'sezon/auto');
        else add('scraper', 'ok', `Wyniki pobierają się z: ${urls.map(u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } }).join(', ')}`,
            season.autoApprove ? 'Pewne wyniki zatwierdzają się same.' : 'Zatwierdzasz je na Pulpicie. Pewne wyniki mogą zatwierdzać się same — włączysz to tutaj.', 'sezon/auto');
    }
    if (!push.isConfigured()) add('push', 'warn', 'Powiadomienia wyłączone', 'Na serwerze brakuje kluczy VAPID (npm run vapid).', 'system');
    else {
        const nicks = new Set(playerSubs.map(p => p.nickname));
        const withPush = players.filter(p => nicks.has(p.nickname)).length;
        // przy automatycznym zatwierdzaniu powiadomienia admina są tylko dodatkiem (wyniki z uwagami)
        if (!adminSubs) add('push', season.autoApprove ? 'info' : 'warn', 'Twój telefon nie dostaje powiadomień', season.autoApprove ? 'Włącz je, jeśli chcesz wiedzieć o wynikach, które wymagają sprawdzenia.' : 'Włącz je, żeby wiedzieć o wynikach do zatwierdzenia.', 'system');
        else add('push', 'ok', `Powiadomienia: ${withPush} z ${players.length} graczy`, '', 'system');
    }

    /* --- pozostałość po starym typerze: dwa typy jednego gracza na ten sam mecz (oba liczą się do rankingu) --- */
    const doubled = preds.length - new Set(preds.map(p => `${p.season}|${p.nickname}|${p.matchId}`)).size;
    if (doubled) add('duplicates', 'warn', `Zdublowane typy: ${doubled}`, 'Usuń je przyciskiem „Napraw duplikaty” w zakładce System — zostanie nowszy typ. Najpierw pobierz kopię bazy.', 'system');

    const count = st => items.filter(i => i.state === st).length;
    const lockAt = S.longTermLockAt(matches, lockMinutes);
    return {
        year: y, items, started, startsAt: lockAt ? new Date(lockAt + lockMinutes * 60000).toISOString() : null,
        todo: count('todo'), warn: count('warn'), ok: count('ok'), ready: count('todo') === 0
    };
}

module.exports = { seasonReadiness };
