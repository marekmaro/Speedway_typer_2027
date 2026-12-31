const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { Season, Match, Prediction, Player, LongTerm, CupMatch, ResultDraft, JobRun, PushSubscription } = require('../models/Database');
const { login, logout, requireAdmin } = require('../middleware/auth');
const { createSeason, recalcMatch, recalcSeason, resolveLongTerm } = require('../services/seasons');
const { applyResult, clearResult, approveDraft, undoAuto, clampScore } = require('../services/results');
const { generateSchedule } = require('../services/schedule');
const { parseDate } = require('../services/importer');
const F = require('../services/format');
const { reschedule, removeMatches, syncTeams } = require('../services/fixtures');
const { wrap, seasonOf, logWrites } = require('./adminShared');
const { scrapeJob, reminderJob, leagueJob } = require('../services/jobs');
const { syncEnabled } = require('../services/league');
const push = require('../services/push');
const cache = require('../services/cache');
const { withLock } = require('../services/locks');
const S = require('../services/scoring');
const { MAX_SCORE, LEAGUE_NAME, LEAGUE_URL } = require('../config');

// ---- logowanie ----
router.post('/login', login);
router.post('/logout', logout);
router.use(requireAdmin);
router.use(cache.invalidateOnWrite);
router.use(logWrites);

router.get('/whoami', (req, res) => res.json({ ok: true }));

// Przygotowanie sezonu: gotowość, import terminarza, play-off, ogłoszenia, eksport, dziennik zmian
router.use(require('./adminTools'));

const clampLock = v => Math.max(0, Math.min(14 * 24 * 60, Math.round(Number(v)) || 0));

/* ================= SEZONY ================= */

const surpriseOf = s => {
    const ws = (s && s.winnerSurprise) || {};
    return { prize: ws.prize || '', message: ws.message || '', revealedBy: ws.revealedBy || [] };
};

/** Zapis treści niespodzianki (bez ruszania listy "kto już odkrył"). */
function setSurprise(season, { prize, message }) {
    const cur = surpriseOf(season);
    season.winnerSurprise = {
        prize: prize === undefined ? cur.prize : String(prize).trim().slice(0, 200),
        message: message === undefined ? cur.message : String(message).trim().slice(0, 1000),
        revealedBy: cur.revealedBy
    };
}

/**
 * Po zamknięciu sezonu: Mistrz dostaje powiadomienie o niespodziance, pozostali - o końcu sezonu.
 * onceOnly: ponowne zamknięcie (np. po korekcie) nie wyśle drugi raz tego samego.
 */
async function announceFinale(season) {
    const [matches, predictions, longTerms, players] = await Promise.all([
        Match.find({ season: season.year }).lean(),
        Prediction.find({ season: season.year }).lean(),
        LongTerm.find({ season: season.year }).lean(),
        Player.find({ seasons: season.year }).lean()
    ]);
    const stats = S.buildPlayerStats({ players, predictions, matches, longTerms });
    const finale = S.buildFinale(season, stats);
    if (!finale) return { champions: [], sent: 0 };
    const names = finale.champions.join(', ');
    let sent = 0;
    for (const p of players) {
        const isChamp = finale.champions.includes(p.nickname);
        if (!(await push.onceOnly(`finale:${season.year}:${p.nickname}:${isChamp ? 'champ' : 'all'}`))) continue;
        sent += await push.notifyPlayer(p.nickname, isChamp
            ? { title: '🏆 Zostałeś Mistrzem Typera!', body: `Sezon ${season.year} jest Twój. Otwórz aplikację — czeka na Ciebie niespodzianka 🎁`, url: `/typuj.html?id=${p.token}`, tag: 'finale' }
            : { title: `🏁 Koniec sezonu ${season.year}`, body: `Mistrzem Typera ${finale.champions.length > 1 ? 'zostają' : 'został'}: ${names}. Zobacz podium!`, url: '/#ranking', tag: 'finale' });
    }
    return { champions: finale.champions, sent };
}

router.get('/seasons', wrap(async (req, res) => {
    const seasons = await Season.find().sort({ year: -1 });
    const out = [];
    for (const s of seasons) {
        out.push({
            year: s.year, label: s.label, isActive: s.isActive, isFinished: s.isFinished,
            lockMinutes: S.lockMinutesOf(s), scoring: S.scoringOf(s), teams: s.teams,
            stageNames: S.stageNamesOf(s),
            results: s.results,
            standingsAdjustments: s.standingsAdjustments || [],
            teamAliases: S.mapToObject(s.teamAliases),
            scraperUrls: s.scraperUrls || [], leagueSync: syncEnabled(s), autoApprove: !!s.autoApprove,
            format: F.formatOf(s),
            announcement: s.announcement && s.announcement.text ? { text: s.announcement.text, at: s.announcement.at } : null,
            winnerSurprise: surpriseOf(s),
            matches: await Match.countDocuments({ season: s.year }),
            predictions: await Prediction.countDocuments({ season: s.year })
        });
    }
    res.json(out);
}));

const cleanTeams = list => [...new Set(list.map(t => String(t).trim()).filter(Boolean))];

/**
 * Nazwy rund fazy finałowej: { 15: 'Półfinały', ... }. Runda z nazwą nie wlicza się do tabeli ligi,
 * więc nazwy muszą być na samym końcu sezonu: bez dziur i bez nienazwanych rund po nich.
 */
function cleanStageNames(input, matches) {
    const names = {};
    Object.entries(input).forEach(([r, name]) => {
        const n = Number(r), text = String(name || '').trim().slice(0, 60);
        if (Number.isInteger(n) && n >= 1 && n <= 99 && text) names[n] = text;
    });
    const rounds = Object.keys(names).map(Number).sort((a, b) => a - b);
    const hole = rounds.find((r, i) => i > 0 && r !== rounds[i - 1] + 1);
    if (hole) return { error: `Rundy fazy finałowej muszą iść po kolei — brakuje nazwy rundy ${hole - 1}.` };
    const after = [...new Set(matches.map(m => Number(m.round)))].find(r => rounds.length && r > rounds[rounds.length - 1]);
    if (after) return { error: `Runda ${after} jest już w terminarzu, a nie ma nazwy — bez niej wliczałaby się do tabeli ligi.` };
    return { names };
}

/** Tworzy lub aktualizuje sezon. Nowy dziedziczy punktację i źródła wyników po poprzednim. */
router.post('/season', wrap(async (req, res) => {
    const { year, label, teams, lockMinutes, lockHours, scoring, stageNames, copyPlayers, activate } = req.body || {};
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) return res.status(400).json({ error: 'Podaj poprawny rok sezonu.' });
    if (wrongYear(label, y)) return res.status(400).json({ error: wrongYear(label, y) });

    const lock = lockMinutes !== undefined && lockMinutes !== '' ? clampLock(lockMinutes)
        : lockHours !== undefined && lockHours !== '' ? clampLock(Number(lockHours) * 60) : undefined;
    const list = Array.isArray(teams) ? cleanTeams(teams) : undefined;
    let season = await Season.findOne({ year: y });
    if (!season) {
        season = await createSeason(y, { label, teams: list, lockMinutes: lock, scoring: scoring && typeof scoring === 'object' ? scoring : null, stageNames });
    } else {
        if (label !== undefined) season.label = label || `${LEAGUE_NAME} ${y}`;
        if (list) season.teams = list;
        if (lock !== undefined) season.lockMinutes = lock;
        if (scoring && typeof scoring === 'object') season.scoring = { ...S.scoringOf(season), ...scoring };
        if (stageNames && Object.keys(stageNames).length) season.stageNames = stageNames;
        F.refreshStageNames(season, await Match.find({ season: y }).select('round').lean());
        await season.save();
    }

    let copied = 0;
    if (copyPlayers) {
        // Przechodzi skład poprzedniego sezonu, a nie wszystkie konta: kto został wypisany, nie wraca za rok
        const prev = (await Season.find().sort({ year: -1 })).find(s => s.year < y);
        const active = await Player.find({ isActive: true });
        const roster = prev ? active.filter(p => p.seasons.includes(prev.year)) : [];
        for (const p of roster.length ? roster : active) {
            if (!p.seasons.includes(y)) { p.seasons.push(y); await p.save(); copied++; }
        }
    }
    if (activate) {
        await Season.updateMany({ year: { $ne: y } }, { $set: { isActive: false } });
        season.isActive = true;
        await season.save();
    }

    res.json({ message: `Sezon ${y} zapisany${copied ? `, przepisano graczy: ${copied}` : ''}.`, season: { year: season.year, isActive: season.isActive } });
}));

/** Nazwa z innym rokiem niż sezon (np. „Liga 2027” przy sezonie 2026) = dwa takie same sezony na liście. */
function wrongYear(label, year) {
    const years = String(label || '').match(/\b20\d\d\b/g);
    return years && !years.includes(String(year))
        ? `Nazwa zawiera rok ${years[0]}, a to jest sezon ${year}. Popraw rok w nazwie. Nowy sezon założysz w „Sezon → Sezony”.` : null;
}

/** Przełączenie aktywnego sezonu. Nie otwiera archiwum - do tego jest osobne /season/reopen. */
router.post('/season/activate', wrap(async (req, res) => {
    const y = Number(req.body.year);
    const season = await Season.findOne({ year: y });
    if (!season) return res.status(404).json({ error: 'Nie ma takiego sezonu.' });
    const previous = await Season.findOne({ isActive: true });
    await Season.updateMany({}, { $set: { isActive: false } });
    season.isActive = true;
    await season.save();
    const open = previous && previous.year !== y && !previous.isFinished && previous.year < y ? previous.year : null;
    res.json({
        message: `Sezon ${y} jest teraz aktywny. Strona główna pokazuje go domyślnie.`
            + (season.isFinished ? ' Uwaga: to archiwum — gracze nie mogą w nim typować.' : '')
            + (open ? ` Sezon ${open} nie jest jeszcze zamknięty — rozlicz go i ogłoś mistrza.` : ''),
        previousOpen: open
    });
}));

/** Zamknięcie sezonu: przyznanie punktów za typy długoterminowe + oznaczenie archiwum. */
router.post('/season/finish', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { champion, bronze, relegation, markFinished, prize, message } = req.body || {};
    const picked = [champion, bronze, relegation].filter(Boolean);
    if (new Set(picked).size !== picked.length) return res.status(400).json({ error: 'Mistrz, brązowy medalista i spadkowicz muszą być różnymi drużynami.' });
    const out = await resolveLongTerm(season.year, { champion, bronze, relegation });
    if (prize !== undefined || message !== undefined) setSurprise(season, { prize, message });
    if (markFinished) season.isFinished = true;
    await season.save();
    let extra = '';
    if (markFinished) {
        const fin = await announceFinale(season);
        if (fin.champions.length) extra = ` Mistrz Typera: ${fin.champions.join(', ')}${fin.sent ? ` (powiadomienia: ${fin.sent})` : ''}.`;
    }
    res.json({ message: `Rozliczono ${out.players} graczy (przyznano ${out.awarded} pkt).${extra}` });
}));

router.post('/season/reopen', wrap(async (req, res) => {
    const season = await seasonOf(req);
    season.isFinished = false;
    await season.save();
    res.json({ message: `Sezon ${season.year} znów otwarty do edycji.` });
}));

/**
 * Ustawienia sezonu: nazwa, nazwy rund, blokada w minutach, korekty tabeli, aliasy drużyn i źródła scrapera.
 * Zmiana blokady nie rusza typów - zmienia tylko moment zamknięcia kolejnych meczów.
 */
router.post('/season/settings', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { lockMinutes, standingsAdjustments, teamAliases, scraperUrls, scoring, winnerSurprise, label, stageNames, leagueSync, autoApprove } = req.body || {};
    if (wrongYear(label, season.year)) return res.status(400).json({ error: wrongYear(label, season.year) });
    if (label !== undefined) season.label = String(label).trim().slice(0, 60) || `${LEAGUE_NAME} ${season.year}`;
    if (stageNames && typeof stageNames === 'object') {
        const out = cleanStageNames(stageNames, await Match.find({ season: season.year }).select('round').lean());
        if (out.error) return res.status(400).json({ error: out.error });
        season.stageNames = out.names;
    }
    if (lockMinutes !== undefined && lockMinutes !== '') season.lockMinutes = clampLock(lockMinutes);
    if (winnerSurprise && typeof winnerSurprise === 'object') setSurprise(season, winnerSurprise);
    if (Array.isArray(standingsAdjustments)) {
        season.standingsAdjustments = standingsAdjustments
            .map(a => ({ team: String(a.team || '').trim(), points: Number(a.points) || 0, reason: String(a.reason || '').slice(0, 200) }))
            .filter(a => a.team && a.points);
    }
    if (teamAliases && typeof teamAliases === 'object') {
        const clean = {};
        Object.entries(teamAliases).forEach(([team, list]) => {
            const arr = (Array.isArray(list) ? list : String(list).split(',')).map(x => String(x).trim()).filter(Boolean);
            if (arr.length) clean[team] = arr;
        });
        season.teamAliases = S.objectToMap(clean);
    }
    if (leagueSync !== undefined) season.leagueSync = !!leagueSync;
    if (autoApprove !== undefined) season.autoApprove = !!autoApprove;
    if (Array.isArray(scraperUrls)) {
        season.scraperUrls = scraperUrls.map(u => String(u).trim()).filter(u => /^https?:\/\//.test(u));
    }
    let recalculated = false;
    if (scoring && typeof scoring === 'object') {
        const next = {};
        ['exact', 'diff', 'winner', 'motrBonus', 'jokerMultiplier', 'longTermEach', 'diffTolerance'].forEach(k => {
            if (scoring[k] !== undefined && scoring[k] !== '' && !isNaN(Number(scoring[k]))) next[k] = Math.max(0, Number(scoring[k]));
        });
        if (next.jokerMultiplier !== undefined) next.jokerMultiplier = Math.max(1, next.jokerMultiplier); // 0 kasowałoby punkty za Jokera
        if (next.diffTolerance !== undefined) next.diffTolerance = Math.min(20, Math.round(next.diffTolerance));
        season.scoring = { ...S.scoringOf(season), ...next };
        recalculated = true;
    }
    await season.save();
    if (recalculated) await recalcSeason(season.year);
    res.json({ message: `Ustawienia sezonu ${season.year} zapisane${recalculated ? ' i punkty przeliczone' : ''}.` });
}));

/* ================= TERMINARZ ================= */

/** Generator terminarza (dwumecze każdy z każdym). dryRun=true zwraca podgląd. */
router.post('/generate-schedule', wrap(async (req, res) => {
    const { teams, startDate, weekGap, slots, doubleRound, skipWeeks, dryRun, season, replace } = req.body || {};
    let schedule;
    try {
        schedule = generateSchedule({ teams, startDate, weekGap, slots, doubleRound, skipWeeks: skipWeeks || [] });
    } catch (e) {
        return res.status(400).json({ error: e.message });
    }
    if (dryRun) {
        return res.json({ message: `Podgląd: ${schedule.length} meczów w ${Math.max(...schedule.map(m => m.round))} kolejkach.`, schedule });
    }

    const y = Number(season) || (await seasonOf(req)).year;
    const target = (await Season.findOne({ year: y })) || (await createSeason(y));
    if (replace) await removeMatches(y, await Match.find({ season: y }).select('_id'));
    let added = 0;
    for (const m of schedule) {
        const r = await Match.updateOne(
            { season: y, round: m.round, homeTeam: m.homeTeam, awayTeam: m.awayTeam },
            { $set: { matchDate: new Date(m.matchDate), timeTbc: false }, $setOnInsert: { isMatchOfTheRound: !!m.isMatchOfTheRound } },
            { upsert: true }
        );
        if (r.upsertedCount) added++;
    }
    target.teams = [...new Set(schedule.flatMap(m => [m.homeTeam, m.awayTeam]))];
    if (!target.label) target.label = `${LEAGUE_NAME} ${y}`;
    F.refreshStageNames(target, await Match.find({ season: y }).select('round').lean());
    await target.save();
    res.json({ message: `Terminarz sezonu ${y} gotowy: ${schedule.length} meczów (${added} nowych).` });
}));

/** Import terminarza z JSON. */
router.post('/load-schedule', wrap(async (req, res) => {
    const { schedule } = req.body || {};
    if (!Array.isArray(schedule) || !schedule.length) return res.status(400).json({ error: 'Oczekiwano niepustej tablicy JSON.' });
    const season = await seasonOf(req);
    const y = season.year;

    let added = 0, updated = 0, bad = 0;
    for (const m of schedule) {
        const date = parseDate(m.matchDate);
        if (!m.round || !m.homeTeam || !m.awayTeam || isNaN(date.getTime())) { bad++; continue; }
        const set = { matchDate: date, timeTbc: !!m.timeTbc };
        if (m.isMatchOfTheRound !== undefined) set.isMatchOfTheRound = !!m.isMatchOfTheRound;
        if (m.note !== undefined) set.note = String(m.note);
        const r = await Match.updateOne(
            { season: y, round: Number(m.round), homeTeam: m.homeTeam, awayTeam: m.awayTeam },
            { $set: set },
            { upsert: true }
        );
        if (r.upsertedCount) added++; else updated++;
    }
    await syncTeams(season);

    res.json({ message: `Sezon ${y}: dodano ${added}, zaktualizowano ${updated}${bad ? `, pominięto błędnych: ${bad}` : ''}.` });
}));

/** Ustawienie wyniku meczu + automatyczne przeliczenie punktów tego meczu. */
router.post('/result', wrap(async (req, res) => {
    const { matchId, homeScore, awayScore, clear, walkover, notify } = req.body || {};
    const match = await Match.findById(matchId);
    if (!match) return res.status(404).json({ error: 'Nie ma takiego meczu.' });

    if (clear) {
        await clearResult(match);
        return res.json({ message: 'Wynik wyczyszczony, punkty wycofane.' });
    }

    const h = clampScore(homeScore), a = clampScore(awayScore);
    if (h === null || a === null) return res.status(400).json({ error: `Wynik musi być liczbą 0-${MAX_SCORE}.` });
    const n = await applyResult(match, h, a, { source: 'admin', walkover: walkover === undefined ? undefined : !!walkover, notify: !!notify });
    await ResultDraft.updateMany({ matchId: String(match._id), status: 'draft' }, { $set: { status: 'rejected', decidedAt: new Date() } });
    res.json({ message: `Wynik ${h}:${a} zapisany${match.isWalkover ? ' jako walkower (typy anulowane)' : ''}. Przeliczono ${n} typów.` });
}));

/** Wpisanie wyników całej kolejki jednym strzałem. */
router.post('/results-bulk', wrap(async (req, res) => {
    const { results } = req.body || {};
    if (!Array.isArray(results)) return res.status(400).json({ error: 'Brak danych.' });
    let ok = 0, unchanged = 0;
    const invalid = [];
    for (const r of results) {
        const h = clampScore(r.homeScore), a = clampScore(r.awayScore);
        const match = await Match.findById(r.matchId);
        if (!match) continue;
        if (h === null || a === null) { invalid.push(`${match.homeTeam} – ${match.awayTeam}`); continue; }
        if (match.homeScore === h && match.awayScore === a) { unchanged++; continue; } // bez zmian - nie ruszamy
        await applyResult(match, h, a, { source: 'admin', notify: !!req.body.notify });
        await ResultDraft.updateMany({ matchId: String(match._id), status: 'draft' }, { $set: { status: 'rejected', decidedAt: new Date() } });
        ok++;
    }
    if (invalid.length && !ok) return res.status(400).json({ error: `Wynik musi być liczbą 0-${MAX_SCORE}: ${invalid.join(', ')}.` });
    res.json({
        message: `Zapisano wyniki ${ok} meczów${unchanged ? `, bez zmian: ${unchanged}` : ''}${invalid.length ? `, pominięto błędne: ${invalid.join(', ')}` : ''}.`,
        saved: ok, unchanged, invalid
    });
}));

/**
 * Edycja meczu. Reguły przełożeń (żużel = deszcz):
 * - typy NIGDY nie są kasowane - wiszą na _id meczu, nie na dacie,
 * - jeśli w chwili przełożenia typy były już zablokowane (a więc jawne), zostają zamrożone,
 *   żeby nikt nie poprawił typu, znając cudze; admin może je świadomie odmrozić,
 * - "termin nieznany" (isPostponed) przed blokadą: typy zostają otwarte i ukryte do nowej daty,
 * - ustawienie nowej daty kończy stan "termin nieznany",
 * - zmiana samej godziny (ten sam dzień, przed blokadą) to nie przełożenie - bez napisu "Przełożony z...".
 */
router.post('/match-edit', wrap(async (req, res) => {
    const { matchId, isMatchOfTheRound, isPostponed, matchDate, note, voidPredictions, predictionsFrozen, isWalkover, round, timeTbc } = req.body || {};
    const match = await Match.findById(matchId);
    if (!match) return res.status(404).json({ error: 'Nie ma takiego meczu.' });
    const season = await Season.findOne({ year: match.season });
    const lockMinutes = S.lockMinutesOf(season);
    const hasResult = match.homeScore !== null && match.homeScore !== undefined;
    // Stan PRZED zmianami: czy typy były już zablokowane (jawne)?
    const lockedBefore = S.isLocked(match, lockMinutes);
    const msgs = [];

    let newDate = null;
    if (matchDate) {
        newDate = parseDate(matchDate);
        if (isNaN(newDate.getTime())) return res.status(400).json({ error: 'Niepoprawna data.' });
        if (match.matchDate && newDate.getTime() === new Date(match.matchDate).getTime()) newDate = null;
    }

    if (round !== undefined && round !== '' && Number(round) !== Number(match.round)) {
        const r = Number(round);
        if (!Number.isInteger(r) || r < 1 || r > 99) return res.status(400).json({ error: 'Numer kolejki musi być liczbą 1-99.' });
        const clash = await Match.findOne({ season: match.season, round: r, homeTeam: match.homeTeam, awayTeam: match.awayTeam });
        if (clash && String(clash._id) !== String(match._id)) {
            return res.status(400).json({ error: `W kolejce ${r} jest już mecz ${match.homeTeam} – ${match.awayTeam}.` });
        }
        match.round = r;
        msgs.push(`przeniesiony do kolejki ${r}`);
    }

    const wasPostponed = !!match.isPostponed;
    const becamePostponed = isPostponed === true && !wasPostponed;
    let frozenByMove = false;
    if (isPostponed !== undefined) match.isPostponed = !!isPostponed;
    if (newDate) {
        // isPostponed z formularza mogło już zmienić stan - reschedule ma widzieć mecz sprzed edycji
        match.isPostponed = wasPostponed;
        const out = reschedule(match, newDate, { lockMinutes });
        frozenByMove = out.frozen;
        match.timeTbc = !!timeTbc;
        msgs.push(`${out.moved ? 'nowy termin' : 'godzina'} ${newDate.toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' })}`);
    } else if (becamePostponed) {
        msgs.push('oznaczony jako przełożony (termin nieznany)');
    }

    if (!newDate && timeTbc !== undefined && !!timeTbc !== !!match.timeTbc) {
        match.timeTbc = !!timeTbc;
        msgs.push(match.timeTbc ? 'godzina do potwierdzenia' : 'godzina potwierdzona');
    }

    if (predictionsFrozen !== undefined) {
        match.predictionsFrozen = !!predictionsFrozen;
        msgs.push(match.predictionsFrozen ? 'typy zamrożone' : 'typy odmrożone');
    } else if (frozenByMove || (lockedBefore && !hasResult && !match.predictionsFrozen && becamePostponed)) {
        match.predictionsFrozen = true;
        if (!match.originalDate) match.originalDate = match.matchDate;
        msgs.push('typy zamrożone (były już jawne w chwili przełożenia)');
    }

    if (isMatchOfTheRound !== undefined) match.isMatchOfTheRound = !!isMatchOfTheRound;
    if (note !== undefined) match.note = String(note).slice(0, 300);
    if (isWalkover !== undefined) {
        if (isWalkover) match.voidPredictions = true;
        else if (match.isWalkover && voidPredictions === undefined) match.voidPredictions = false;
        match.isWalkover = !!isWalkover;
    }
    if (voidPredictions !== undefined) match.voidPredictions = !!voidPredictions;
    await match.save();
    // Złoty Kask / anulowanie zmieniają punktację, więc od razu przeliczamy
    await recalcMatch(match, season);
    res.json({ message: `Mecz zaktualizowany${msgs.length ? ': ' + msgs.join(', ') : ''}.` });
}));

router.post('/match-add', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { round, homeTeam, awayTeam, matchDate, isMatchOfTheRound, timeTbc } = req.body || {};
    if (!round || !homeTeam || !awayTeam || !matchDate) return res.status(400).json({ error: 'Uzupełnij kolejkę, drużyny i datę.' });
    if (homeTeam === awayTeam) return res.status(400).json({ error: 'Drużyna nie może grać sama ze sobą.' });
    const r = Number(round);
    if (!Number.isInteger(r) || r < 1 || r > 99) return res.status(400).json({ error: 'Numer kolejki musi być liczbą 1-99.' });
    const date = parseDate(matchDate);
    if (isNaN(date.getTime())) return res.status(400).json({ error: 'Niepoprawna data.' });
    const exists = await Match.findOne({ season: season.year, round: r, homeTeam, awayTeam });
    if (exists) return res.status(400).json({ error: `Ten mecz jest już w kolejce ${r} — zmień jego termin w edycji meczu.` });
    await Match.create({ season: season.year, round: r, homeTeam, awayTeam, matchDate: date, isMatchOfTheRound: !!isMatchOfTheRound, timeTbc: !!timeTbc });
    if (season.teams && season.teams.length && (!season.teams.includes(homeTeam) || !season.teams.includes(awayTeam))) {
        season.teams = [...new Set([...season.teams, homeTeam, awayTeam])];
        F.refreshStageNames(season, await Match.find({ season: season.year }).select('round').lean());
        await season.save();
    }
    res.json({ message: `Mecz ${homeTeam} – ${awayTeam} dodany do kolejki ${r}.` });
}));

router.post('/match-delete', wrap(async (req, res) => {
    const { matchId } = req.body || {};
    const match = await Match.findById(matchId);
    if (!match) return res.status(404).json({ error: 'Nie ma takiego meczu.' });
    await Prediction.deleteMany({ season: match.season, matchId: String(match._id) });
    await Match.deleteOne({ _id: match._id });
    await ResultDraft.deleteMany({ matchId: String(match._id) });
    res.json({ message: 'Mecz i powiązane typy usunięte.' });
}));

/** Czyszczenie rund od podanego numeru w górę (np. błędna faza play-off). */
router.post('/clean-rounds', wrap(async (req, res) => {
    const season = await seasonOf(req);
    // bez podanej kolejki: tylko faza finałowa (jej początek zależy od liczby drużyn)
    const from = Number(req.body.from) || F.formatOf(season).firstFinal;
    const gone = await removeMatches(season.year, await Match.find({ season: season.year, round: { $gte: from } }).select('_id'));
    res.json({ message: `Usunięto ${gone.matches} meczów od kolejki ${from} wraz z typami.` });
}));

/* ================= GRACZE ================= */

router.post('/player', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const fullName = String(req.body.fullName || '').trim();
    const nickname = String(req.body.nickname || '').trim();
    if (!nickname) return res.status(400).json({ error: 'Pseudonim jest wymagany.' });
    if (nickname.length > 30) return res.status(400).json({ error: 'Pseudonim może mieć najwyżej 30 znaków.' });

    let player = await Player.findOne({ nickname });
    if (!player) {
        player = await Player.create({
            fullName, nickname,
            token: crypto.randomBytes(12).toString('hex'),
            seasons: [season.year]
        });
    } else {
        if (fullName) player.fullName = fullName;
        if (!player.token) player.token = crypto.randomBytes(12).toString('hex');
        if (!player.seasons.includes(season.year)) player.seasons.push(season.year);
        player.isActive = true;
        await player.save();
    }
    res.json({ message: `Gracz ${nickname} zapisany.`, token: player.token });
}));

router.get('/players', wrap(async (req, res) => {
    const players = await Player.find().sort({ nickname: 1 });
    res.json(players.map(p => ({
        nickname: p.nickname, fullName: p.fullName, token: p.token,
        isActive: p.isActive, seasons: p.seasons, lastSeenAt: p.lastSeenAt || null
    })));
}));

router.post('/player/token', wrap(async (req, res) => {
    const player = await Player.findOne({ nickname: req.body.nickname });
    if (!player) return res.status(404).json({ error: 'Nie ma takiego gracza.' });
    player.token = crypto.randomBytes(12).toString('hex');
    await player.save();
    res.json({ message: `Nowy link dla ${player.nickname} wygenerowany (stary przestał działać).`, token: player.token });
}));

router.post('/player/toggle', wrap(async (req, res) => {
    const player = await Player.findOne({ nickname: req.body.nickname });
    if (!player) return res.status(404).json({ error: 'Nie ma takiego gracza.' });
    player.isActive = !player.isActive;
    await player.save();
    res.json({ message: `${player.nickname}: ${player.isActive ? 'aktywny' : 'wstrzymany'}.` });
}));

/**
 * Zmiana pseudonimu (i imienia). Pseudonim jest kluczem w typach, więc przenosimy go wszędzie:
 * typy, typy sezonowe, puchar i subskrypcje push. Link (token) gracza się nie zmienia.
 */
router.post('/player/rename', wrap(async (req, res) => {
    const { nickname, newNickname, fullName } = req.body || {};
    const player = await Player.findOne({ nickname });
    if (!player) return res.status(404).json({ error: 'Nie ma takiego gracza.' });
    const next = String(newNickname === undefined ? nickname : newNickname).trim();
    if (!next) return res.status(400).json({ error: 'Pseudonim nie może być pusty.' });
    if (next.length > 30) return res.status(400).json({ error: 'Pseudonim może mieć najwyżej 30 znaków.' });
    if (next !== nickname) {
        if (await Player.findOne({ nickname: next })) return res.status(409).json({ error: `Pseudonim „${next}” jest już zajęty.` });
        player.nickname = next;
        await Prediction.updateMany({ nickname }, { $set: { nickname: next } });
        await LongTerm.updateMany({ nickname }, { $set: { nickname: next } });
        await CupMatch.updateMany({ player1: nickname }, { $set: { player1: next } });
        await CupMatch.updateMany({ player2: nickname }, { $set: { player2: next } });
        await PushSubscription.updateMany({ nickname }, { $set: { nickname: next } });
    }
    if (fullName !== undefined) player.fullName = String(fullName).trim().slice(0, 80);
    await player.save();
    res.json({ message: next !== nickname ? `Zmieniono pseudonim: ${nickname} → ${next}. Typy i punkty przeniesione.` : 'Dane gracza zapisane.' });
}));

/** Zapisanie gracza do sezonu (albo wypisanie). */
router.post('/player/season', wrap(async (req, res) => {
    const { nickname, year, join } = req.body || {};
    const player = await Player.findOne({ nickname });
    if (!player) return res.status(404).json({ error: 'Nie ma takiego gracza.' });
    const y = Number(year);
    if (join === false) player.seasons = player.seasons.filter(s => s !== y);
    else if (!player.seasons.includes(y)) player.seasons.push(y);
    await player.save();
    res.json({ message: `${nickname}: sezony ${player.seasons.join(', ') || '-'}` });
}));

/** Skład sezonu jednym zapisem: grają dokładnie wskazani gracze. Typy wypisanych zostają w bazie. */
router.post('/season/players', wrap(async (req, res) => {
    const season = await seasonOf(req);
    if (!Array.isArray(req.body.nicknames)) return res.status(400).json({ error: 'Wybierz graczy.' });
    const y = season.year, chosen = new Set(req.body.nicknames.map(String));
    const added = [], removed = [];
    for (const p of await Player.find()) {
        const inside = p.seasons.includes(y), wanted = chosen.has(p.nickname);
        if (inside === wanted) continue;
        p.seasons = wanted ? [...p.seasons, y] : p.seasons.filter(s => s !== y);
        await p.save();
        (wanted ? added : removed).push(p.nickname);
    }
    const parts = [added.length ? `dopisani: ${added.join(', ')}` : '', removed.length ? `wypisani: ${removed.join(', ')}` : ''].filter(Boolean);
    res.json({ message: parts.length ? `Skład sezonu ${y} — ${parts.join('; ')}.` : `Skład sezonu ${y} bez zmian.`, added, removed });
}));

/** Pary pucharowe usuwanego gracza - bez tego w drabince zostałby "duch" bez profilu. */
async function removeCupPairs(nickname, where = {}) {
    await CupMatch.deleteMany({ ...where, player1: nickname });
    await CupMatch.deleteMany({ ...where, player2: nickname });
}

router.post('/delete-player', wrap(async (req, res) => {
    const { nickname, onlySeason } = req.body || {};
    if (!nickname) return res.status(400).json({ error: 'Nie podano gracza.' });
    if (onlySeason) {
        const y = Number(onlySeason);
        await Prediction.deleteMany({ season: y, nickname });
        await LongTerm.deleteMany({ season: y, nickname });
        await removeCupPairs(nickname, { season: y });
        await Player.updateOne({ nickname }, { $pull: { seasons: y } });
        return res.json({ message: `${nickname} usunięty z sezonu ${y} (historia innych sezonów zostaje).` });
    }
    await Player.deleteOne({ nickname });
    await Prediction.deleteMany({ nickname });
    await LongTerm.deleteMany({ nickname });
    await removeCupPairs(nickname);
    await PushSubscription.deleteMany({ nickname });
    res.json({ message: `Gracz ${nickname} usunięty wraz z całą historią.` });
}));

/* ================= TYPY ================= */

/** Pełne typy sezonu (bez maskowania) - tylko dla admina. */
router.get('/predictions', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const preds = await Prediction.find({ season: season.year }).lean();
    res.json(preds.map(p => ({ nickname: p.nickname, matchId: p.matchId, homePred: p.homePred, awayPred: p.awayPred, usedJoker: !!p.usedJoker, pointsEarned: p.pointsEarned ?? null, source: p.source })));
}));

router.post('/predict', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { nickname, matchId, homePred, awayPred, usedJoker } = req.body || {};
    if (!nickname || !matchId) return res.status(400).json({ error: 'Wybierz gracza i mecz.' });
    const h = clampScore(homePred), a = clampScore(awayPred);
    if (h === null || a === null) return res.status(400).json({ error: `Typ musi być liczbą 0-${MAX_SCORE}.` });

    const match = await Match.findById(matchId);
    if (!match || match.season !== season.year) return res.status(404).json({ error: 'Nie ma takiego meczu w tym sezonie.' });
    const player = await Player.findOne({ nickname });
    if (!player) return res.status(404).json({ error: 'Nie ma takiego gracza.' });
    if (usedJoker && match.voidPredictions) return res.status(400).json({ error: 'Typy na ten mecz są anulowane — Joker nic by nie dał.' });

    await withLock(`typy:${player.token}`, async () => {
    // Joker jest jeden: postawiony tutaj znika z innego meczu, także rozegranego - admin ma to widzieć w odpowiedzi i w dzienniku
    const moved = usedJoker ? await Prediction.find({ season: season.year, nickname, matchId: { $ne: String(matchId) }, usedJoker: true }).lean() : [];
    const from = moved.length ? await Match.findById(moved[0].matchId) : null;
    if (moved.length) await Prediction.updateMany({ season: season.year, nickname, matchId: { $ne: String(matchId) }, usedJoker: true }, { $set: { usedJoker: false } });
    const before = await Prediction.findOne({ season: season.year, nickname, matchId: String(matchId) }).lean();
    const was = before ? `${before.homePred}:${before.awayPred}${before.usedJoker ? ' 🃏' : ''}` : 'brak';
    const joker = usedJoker === undefined ? !!(before && before.usedJoker) : !!usedJoker;
    const note = from ? ` Joker przeniesiony z meczu ${from.homeTeam} – ${from.awayTeam}.` : '';
    await Prediction.findOneAndUpdate(
        { season: season.year, nickname, matchId: String(matchId) },
        { homePred: h, awayPred: a, usedJoker: joker, source: 'admin' },
        { upsert: true }
    );

    const s = await Season.findOne({ year: season.year });
    if (match.homeScore !== null) await recalcMatch(match, s);
    await recalcSeason(season.year); // joker mógł się przenieść
    // pełna treść idzie do dziennika zmian: poprawki typów przez admina muszą być do sprawdzenia
    res.locals.log = `Typ gracza ${nickname} na ${match.homeTeam} – ${match.awayTeam}: ${h}:${a}${joker ? ' 🃏' : ''} (było: ${was}).${note}`;
    res.json({ message: `Typ ${nickname} na ${match.homeTeam} - ${match.awayTeam} zapisany.${note}` });
    });
}));

router.post('/predict-delete', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { nickname, matchId } = req.body || {};
    const before = await Prediction.findOne({ season: season.year, nickname, matchId: String(matchId) }).lean();
    const match = before ? await Match.findById(matchId) : null;
    await Prediction.deleteOne({ season: season.year, nickname, matchId: String(matchId) });
    if (before) res.locals.log = `Usunięto typ gracza ${nickname} na ${match ? `${match.homeTeam} – ${match.awayTeam}` : 'usunięty mecz'} (był ${before.homePred}:${before.awayPred})`;
    res.json({ message: 'Typ usunięty.' });
}));

/** Typy sezonowe bez zakrywania - przed startem sezonu na stronie publicznej są ukryte, a admin musi je widzieć. */
router.get('/longterms', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const list = await LongTerm.find({ season: season.year }).lean();
    res.json(list.map(l => ({ nickname: l.nickname, champion: l.champion || '', bronze: l.bronze || '', relegation: l.relegation || '', pointsEarned: l.pointsEarned || 0 })));
}));

router.post('/longterm', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { nickname, champion, bronze, relegation } = req.body || {};
    if (!nickname) return res.status(400).json({ error: 'Wybierz gracza.' });
    const picked = [champion, bronze, relegation].filter(Boolean);
    if (new Set(picked).size !== picked.length) return res.status(400).json({ error: 'Typy sezonowe muszą wskazywać trzy różne drużyny.' });
    await LongTerm.findOneAndUpdate(
        { season: season.year, nickname },
        { champion: champion || '', bronze: bronze || '', relegation: relegation || '' },
        { upsert: true }
    );
    // sezon już rozliczony: poprawiony typ od razu dostaje (albo traci) punkty
    const r = season.results || {};
    if (r.champion || r.bronze || r.relegation) await resolveLongTerm(season.year, { champion: r.champion, bronze: r.bronze, relegation: r.relegation });
    res.locals.log = `Typy sezonowe gracza ${nickname}: mistrz ${champion || '—'}, brąz ${bronze || '—'}, spadek ${relegation || '—'}`;
    res.json({ message: `Typy sezonowe gracza ${nickname} zapisane.` });
}));

router.post('/recalculate', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const out = await recalcSeason(season.year);
    res.json({ message: `Przeliczono ${out.predictions} typów sezonu ${season.year} (zmian: ${out.changed}).` });
}));

/** Zapasowe czyszczenie duplikatów (po v2 nie powinny już powstawać). */
router.post('/fix-duplicates', wrap(async (req, res) => {
    const all = await Prediction.find().sort({ updatedAt: -1, _id: -1 });
    const seen = new Set();
    let deleted = 0;
    for (const p of all) {
        const key = `${p.season}_${p.nickname}_${p.matchId}`;
        if (seen.has(key)) { await Prediction.deleteOne({ _id: p._id }); deleted++; }
        else seen.add(key);
    }
    // duplikaty ze starej bazy blokowały indeks unikalny - teraz może powstać
    if (Prediction.createIndexes) await Prediction.createIndexes();
    // Jeden joker na sezon
    const players = await Player.find().select('nickname');
    let jokersFixed = 0;
    const seasons = await Season.find();
    for (const s of seasons) {
        const fixedBefore = jokersFixed;
        const byId = S.indexMatches(await Match.find({ season: s.year }).lean());
        for (const pl of players) {
            const jokers = await Prediction.find({ season: s.year, nickname: pl.nickname, usedJoker: true });
            const keep = S.keepJoker(jokers, byId, S.lockMinutesOf(s));
            for (const extra of jokers.filter(j => j !== keep)) {
                extra.usedJoker = false;
                await extra.save();
                jokersFixed++;
            }
        }
        if (jokersFixed > fixedBefore) await recalcSeason(s.year); // punkty z podwójnego jokera muszą zniknąć
    }
    res.json({ message: `Usunięto ${deleted} duplikatów, poprawiono ${jokersFixed} nadmiarowych jokerów.` });
}));

/* ================= PUCHAR TYPERÓW ================= */

router.post('/cup-match', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { stage, roundNumber, player1, player2, score1, score2, autoScore } = req.body || {};
    if (!stage || !player1 || !player2) return res.status(400).json({ error: 'Podaj fazę i obu graczy.' });
    if (player1 === player2) return res.status(400).json({ error: 'Gracz nie może grać sam ze sobą.' });
    const badScore = v => v !== '' && v !== undefined && v !== null && !(Number.isFinite(Number(v)) && Number(v) >= 0);
    if (badScore(score1) || badScore(score2)) return res.status(400).json({ error: 'Punkty muszą być liczbą nieujemną.' });
    await CupMatch.findOneAndUpdate(
        { season: season.year, stage, player1, player2 },
        {
            roundNumber: Number(roundNumber) || null,
            score1: score1 === '' || score1 === undefined ? null : Number(score1),
            score2: score2 === '' || score2 === undefined ? null : Number(score2),
            autoScore: autoScore !== false
        },
        { upsert: true }
    );
    res.json({ message: 'Para pucharowa zapisana.' });
}));

router.post('/cup-delete', wrap(async (req, res) => {
    await CupMatch.deleteOne({ _id: req.body.id });
    res.json({ message: 'Para usunięta.' });
}));

/** Automatyczne policzenie wyników H2H na podstawie punktów z danej kolejki. */
router.post('/cup-autoscore', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const cups = await CupMatch.find({ season: season.year, autoScore: true });
    const matches = await Match.find({ season: season.year });
    const preds = await Prediction.find({ season: season.year });

    const roundOf = {};
    matches.forEach(m => { roundOf[String(m._id)] = m.round; });
    const sum = (nick, round) => preds
        .filter(p => p.nickname === nick && roundOf[p.matchId] === round && p.pointsEarned !== null)
        .reduce((acc, p) => acc + p.pointsEarned, 0);

    let updated = 0;
    for (const c of cups) {
        if (!c.roundNumber) continue;
        c.score1 = sum(c.player1, c.roundNumber);
        c.score2 = sum(c.player2, c.roundNumber);
        await c.save();
        updated++;
    }
    res.json({ message: `Przeliczono ${updated} par pucharowych z punktów kolejek.` });
}));

/** Automatyczne rozstawienie drabinki wg aktualnego rankingu (1 vs 8, 2 vs 7...). */
router.post('/cup-generate', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { stage, roundNumber, count } = req.body || {};
    if (!stage || !roundNumber) return res.status(400).json({ error: 'Podaj fazę i numer kolejki.' });

    const [matches, preds, players, longTerms] = await Promise.all([
        Match.find({ season: season.year }),
        Prediction.find({ season: season.year }),
        Player.find({ seasons: season.year, isActive: true }).select('nickname'),
        LongTerm.find({ season: season.year })
    ]);
    const stats = S.buildPlayerStats({ players, predictions: preds, matches, longTerms });
    const pool = stats.slice(0, Number(count) || stats.length);
    if (pool.length < 2) return res.status(400).json({ error: 'Za mało graczy w rankingu.' });

    let created = 0;
    for (let i = 0; i < Math.floor(pool.length / 2); i++) {
        const p1 = pool[i].nickname, p2 = pool[pool.length - 1 - i].nickname;
        await CupMatch.findOneAndUpdate(
            { season: season.year, stage, player1: p1, player2: p2 },
            { roundNumber: Number(roundNumber), autoScore: true, score1: null, score2: null },
            { upsert: true }
        );
        created++;
    }
    res.json({ message: `Rozstawiono ${created} par (${stage}) na kolejkę ${roundNumber}.` });
}));

/* ================= WYNIKI ZE SCRAPERA (DRAFTY) ================= */

router.get('/drafts', wrap(async (req, res) => {
    const status = req.query.status || 'draft';
    const drafts = await ResultDraft.find(status === 'all' ? {} : { status }).sort({ createdAt: -1 }).lean();
    const list = drafts.slice(0, 100);
    const matches = await Match.find({ _id: { $in: list.map(d => d.matchId) } }).lean();
    const byId = S.indexMatches(matches);
    res.json(list.map(d => {
        const m = byId[d.matchId];
        return {
            ...d,
            match: m ? {
                _id: String(m._id), round: m.round, homeTeam: m.homeTeam, awayTeam: m.awayTeam, matchDate: m.matchDate,
                homeScore: m.homeScore, awayScore: m.awayScore, isMatchOfTheRound: m.isMatchOfTheRound
            } : null
        };
    }));
}));

/** Zatwierdzenie jednego draftu (opcjonalnie z poprawionym wynikiem). */
router.post('/drafts/approve', wrap(async (req, res) => {
    const { id, homeScore, awayScore, force, notify } = req.body || {};
    const draft = await ResultDraft.findById(id);
    if (!draft || draft.status !== 'draft') return res.status(404).json({ error: 'Draft nie istnieje albo został już rozpatrzony.' });
    try {
        const out = await approveDraft(draft, { homeScore, awayScore, force, notify });
        res.json({ message: `Zatwierdzono ${out.match.homeTeam} – ${out.match.awayTeam} ${out.h}:${out.a}. Przeliczono ${out.n} typów.` });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
}));

/**
 * "Zatwierdź wszystkie bez uwag": tylko drafty bez blokerów I bez ostrzeżeń (najczęstszy przypadek: jeden klik po kolejce).
 * Draft z ostrzeżeniem (np. źródła podają różne wyniki) admin zatwierdza pojedynczo - po rzuceniu okiem na fragment ze źródła.
 */
router.post('/drafts/approve-all', wrap(async (req, res) => {
    const drafts = await ResultDraft.find({ status: 'draft' });
    let ok = 0, skipped = 0;
    for (const d of drafts) {
        if ((d.blockers || []).length || (d.warnings || []).length) { skipped++; continue; }
        try { await approveDraft(d, { notify: req.body.notify !== false }); ok++; } catch (e) { skipped++; }
    }
    res.json({ message: `Zatwierdzono ${ok} wyników${skipped ? `, pominięto ${skipped} (wymagają ręcznej weryfikacji)` : ''}.` });
}));

router.post('/drafts/reject', wrap(async (req, res) => {
    const draft = await ResultDraft.findById(req.body.id);
    if (!draft) return res.status(404).json({ error: 'Nie ma takiego draftu.' });
    await ResultDraft.updateOne({ _id: draft._id }, { $set: { status: 'rejected', decidedAt: new Date() } });
    res.json({ message: 'Draft odrzucony. Ten sam wynik nie wróci przy kolejnym pobraniu.' });
}));

/** Wyniki zatwierdzone automatycznie w ostatnich 7 dniach - można je cofnąć jednym kliknięciem. */
router.get('/drafts/auto', wrap(async (req, res) => {
    const drafts = await ResultDraft.find({ status: 'approved', autoApproved: true, decidedAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }).sort({ decidedAt: -1 }).lean();
    const byId = S.indexMatches(await Match.find({ _id: { $in: drafts.map(d => d.matchId) } }).lean());
    res.json(drafts.filter(d => byId[d.matchId] && byId[d.matchId].homeScore === d.homeScore && byId[d.matchId].awayScore === d.awayScore).map(d => ({
        _id: String(d._id), homeScore: d.homeScore, awayScore: d.awayScore, decidedAt: d.decidedAt, source: d.source, sourceUrl: d.sourceUrl,
        round: byId[d.matchId].round, homeTeam: byId[d.matchId].homeTeam, awayTeam: byId[d.matchId].awayTeam
    })));
}));

router.post('/drafts/undo', wrap(async (req, res) => {
    const draft = await ResultDraft.findById(req.body.id);
    if (!draft || draft.status !== 'approved' || !draft.autoApproved) return res.status(404).json({ error: 'Tego wyniku nie zatwierdził automat.' });
    try {
        const m = await undoAuto(draft);
        res.json({ message: `Cofnięto ${m.homeTeam} – ${m.awayTeam} ${draft.homeScore}:${draft.awayScore}. Punkty wycofane, wynik czeka na Twoją decyzję.` });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
}));

/* ================= ZADANIA W TLE ================= */

router.get('/jobs', wrap(async (req, res) => {
    const runs = await JobRun.find().sort({ createdAt: -1 }).limit(40).lean();
    const league = await JobRun.findOne({ job: 'league' }).sort({ createdAt: -1 }).lean();
    res.json({
        league: league ? { ok: league.ok, summary: league.summary, createdAt: league.createdAt } : null,
        runs: runs.map(r => ({ job: r.job, ok: r.ok, summary: r.summary, createdAt: r.createdAt, details: r.details })),
        push: { enabled: push.isConfigured(), subscriptions: await PushSubscription.countDocuments({}), admins: await PushSubscription.countDocuments({ isAdmin: true }) },
        scraper: { envUrls: String(process.env.SCRAPER_URLS || '').split(/[\s,]+/).filter(Boolean), leagueUrl: LEAGUE_URL }
    });
}));

router.post('/jobs/scrape', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const out = await scrapeJob({ season });
    res.json({ message: `Scraper: ${out.summary}`, ...out });
}));

/** Godziny ze strony ligi od razu (bez czekania na codzienne sprawdzenie). */
router.post('/jobs/league', wrap(async (req, res) => {
    const season = await seasonOf(req);
    if (season.isFinished) return res.status(400).json({ error: 'Ten sezon jest zamknięty.' });
    const out = await leagueJob({ season, force: true });
    if (!out.ok) return res.status(502).json({ error: out.summary });
    res.json({ message: `Strona ligi: ${out.summary}`, ...out });
}));

router.post('/jobs/reminders', wrap(async (req, res) => {
    const out = await reminderJob();
    res.json({ message: `Przypomnienia: ${out.summary}` });
}));

/* ================= POWIADOMIENIA ADMINA ================= */

router.post('/push/subscribe', wrap(async (req, res) => {
    if (!push.isConfigured()) return res.status(503).json({ error: 'Brak kluczy VAPID w zmiennych środowiskowych.' });
    try { await push.saveSubscription(req.body.subscription, { isAdmin: true, userAgent: req.headers['user-agent'] }); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    res.json({ message: 'To urządzenie dostanie powiadomienia admina (nowe wyniki do zatwierdzenia).' });
}));

router.post('/push/test', wrap(async (req, res) => {
    const { nickname } = req.body || {};
    const payload = { title: '🏍️ Test powiadomień', body: 'Jeśli to widzisz, powiadomienia działają.', url: nickname ? '/' : '/admin' };
    const n = nickname ? await push.notifyPlayer(nickname, payload) : await push.notifyAdmins(payload);
    res.json({ message: `Wysłano ${n} powiadomień.` });
}));

/* ================= KOPIA ZAPASOWA ================= */

router.get('/backup', wrap(async (req, res) => {
    const data = {
        exportedAt: new Date().toISOString(),
        version: 3,
        seasons: await Season.find(),
        players: await Player.find(),
        matches: await Match.find(),
        predictions: await Prediction.find(),
        longTerms: await LongTerm.find(),
        cupMatches: await CupMatch.find()
    };
    res.setHeader('Content-Disposition', `attachment; filename="typer-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(data);
}));

const BACKUP_MODELS = [['seasons', Season], ['players', Player], ['matches', Match], ['predictions', Prediction], ['longTerms', LongTerm], ['cupMatches', CupMatch]];

/** Kontrola pliku kopii, zanim cokolwiek zmienimy w bazie. */
function backupProblem(backup, mode) {
    if (!backup || !Array.isArray(backup.matches)) return 'To nie wygląda na plik kopii zapasowej.';
    for (const [key] of BACKUP_MODELS) {
        if (backup[key] !== undefined && !Array.isArray(backup[key])) return `Uszkodzona kopia: „${key}” nie jest listą.`;
        if ((backup[key] || []).some(r => !r || !r._id)) return `Uszkodzona kopia: w „${key}” są wpisy bez identyfikatora.`;
    }
    if (mode === 'replace' && (!(backup.seasons || []).length || !(backup.players || []).length)) {
        return 'Kopia nie zawiera sezonów albo graczy — zastąpienie skasowałoby wszystko.';
    }
    return null;
}

/** Przywrócenie z kopii. mode=merge (domyślnie) albo mode=replace. */
router.post('/restore', wrap(async (req, res) => {
    const { backup, mode } = req.body || {};
    const problem = backupProblem(backup, mode);
    if (problem) return res.status(400).json({ error: problem });
    const insert = async rows => {
        for (const [key, Model] of BACKUP_MODELS) {
            for (const row of (rows[key] || [])) {
                const doc = { ...row };
                delete doc.__v;
                await Model.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
            }
        }
    };
    if (mode !== 'replace') {
        await insert(backup);
        return res.json({ message: 'Kopia przywrócona.' });
    }
    // Zastąpienie: obecne dane zostają w pamięci, więc błąd w połowie nie zostawi pustej bazy
    const current = {};
    for (const [key, Model] of BACKUP_MODELS) current[key] = (await Model.find().lean()).map(d => ({ ...d }));
    const wipe = () => Promise.all(BACKUP_MODELS.map(([, Model]) => Model.deleteMany({})));
    await wipe();
    try { await insert(backup); }
    catch (e) {
        await wipe();
        await insert(current);
        throw new Error(`Nie udało się wgrać kopii (${e.message}). Przywrócono poprzednie dane.`);
    }
    res.json({ message: 'Kopia przywrócona, poprzednie dane zastąpione.' });
}));

module.exports = router;
