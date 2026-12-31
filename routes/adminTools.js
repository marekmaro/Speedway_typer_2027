/* ------------------------------------------------------------------
   Narzędzia admina do prowadzenia sezonu, niezależne od roku:
   gotowość sezonu, import terminarza, godziny kolejki, Złoty Kask, faza finałowa,
   zmiana nazwy drużyny, ogłoszenia, eksport CSV i dziennik zmian.
   Montowane w adminRoutes.js, więc logowanie i czyszczenie cache są już załatwione.
------------------------------------------------------------------- */
const express = require('express');
const router = express.Router();
const { Season, Match, Prediction, Player, LongTerm, CupMatch, ResultDraft, AdminLog } = require('../models/Database');
const { currentYear, recalcMatch } = require('../services/seasons');
const S = require('../services/scoring');
const F = require('../services/format');
const I = require('../services/importer');
const X = require('../services/fixtures');
const { planStage, LABELS } = require('../services/playoff');
const { seasonReadiness } = require('../services/readiness');
const push = require('../services/push');
const Scraper = require('../services/scraper');
const { LEAGUE_NAME, LEAGUE_URL } = require('../config');
const { wrap, seasonOf } = require('./adminShared');

const fmtWhen = d => new Date(d).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/* ================= PRZYGOTOWANIE SEZONU ================= */

router.get('/season/readiness', wrap(async (req, res) => res.json(await seasonReadiness(await seasonOf(req)))));

/** Dane do formularza "Nowy sezon": najbliższy wolny rok, drużyny z gotowego terminarza albo z ostatniego sezonu. */
router.get('/season/template', wrap(async (req, res) => {
    const seasons = await Season.find().sort({ year: -1 }).lean();
    const now = currentYear();
    const last = seasons.length ? seasons[0].year : now - 1;
    // w styczniu 2027 po sezonie 2026 proponujemy 2027, a nie 2028; przeskok tylko, gdy ten rok już jest
    const year = Number(req.query.year) || Math.max(last + 1, now);
    const prev = seasons.find(s => s.year < year) || null;
    const preset = I.readPreset(year);
    res.json({
        year,
        label: preset ? preset.label : prev && prev.label && prev.label.includes(String(prev.year)) ? prev.label.replace(String(prev.year), String(year)) : `${LEAGUE_NAME} ${year}`,
        teams: preset ? Object.values(preset.teams) : (prev && prev.teams) || [],
        teamsFrom: preset ? 'preset' : prev ? prev.year : null,
        lockMinutes: 1,
        inherits: prev ? { year: prev.year, scoring: S.scoringOf(prev), scraperUrls: (prev.scraperUrls || []).length } : null
    });
}));

/** Usunięcie sezonu utworzonego przez pomyłkę. Aktywnego i takiego z typami graczy albo wynikami usunąć się nie da. */
router.post('/season/delete', wrap(async (req, res) => {
    const y = Number(req.body.year);
    const season = await Season.findOne({ year: y });
    if (!season) return res.status(404).json({ error: 'Nie ma takiego sezonu.' });
    if (season.isActive) return res.status(400).json({ error: 'To aktywny sezon — najpierw ustaw inny jako aktywny.' });
    const matches = await Match.find({ season: y });
    const preds = await Prediction.countDocuments({ season: y });
    if (preds || matches.some(X.hasResult)) return res.status(400).json({ error: `Sezon ${y} ma już ${preds} typów lub wyniki — takiego sezonu nie usuwamy.` });
    await Match.deleteMany({ season: y });
    await LongTerm.deleteMany({ season: y });
    await CupMatch.deleteMany({ season: y });
    await ResultDraft.deleteMany({ season: y });
    await Player.updateMany({ seasons: y }, { $pull: { seasons: y } });
    await Season.deleteOne({ year: y });
    res.json({ message: `Sezon ${y} usunięty (${matches.length} meczów).` });
}));

/** Zmiana nazwy drużyny w sezonie, np. nowy sponsor. Typy i wyniki zostają. */
router.post('/team-rename', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const from = String(req.body.from || '').trim(), to = String(req.body.to || '').trim().slice(0, 60);
    const teams = season.teams || [];
    if (!teams.includes(from)) return res.status(404).json({ error: 'Nie ma takiej drużyny w tym sezonie.' });
    if (!to) return res.status(400).json({ error: 'Podaj nową nazwę drużyny.' });
    if (from === to) return res.json({ message: 'Bez zmian.' });
    if (teams.includes(to)) return res.status(409).json({ error: `Drużyna „${to}” już jest w tym sezonie.` });
    const n = await X.renameTeam(season, from, to);
    res.json({ message: `${from} → ${to} (${n} meczów). Typy i punkty bez zmian.` });
}));

/* ================= TERMINARZ ================= */

/** Lata, dla których aplikacja ma gotowy terminarz (pliki data/terminarz-<rok>.json). */
router.get('/schedule-presets', wrap(async (req, res) => {
    res.json(I.presetYears().map(year => {
        const p = I.readPreset(year);
        return { year, label: p.label, source: p.source, note: p.note, matches: p.rounds.reduce((n, r) => n + r.length, 0), rounds: p.rounds.length };
    }));
}));

/** Strona ligi jako tekst. Kopia z podglądu wystarcza na zapis, więc zapisujemy dokładnie to, co admin widział. */
const leaguePages = new Map(); // adres -> { at, text }
async function leagueText(year, fresh) {
    const url = LEAGUE_URL.replace(/\{rok\}/g, String(year));
    const kept = leaguePages.get(url);
    if (!fresh && kept && Date.now() - kept.at < 30 * 60 * 1000) return { url, text: kept.text };
    const text = I.htmlToLines(await Scraper.fetchHtml(url)).join('\n');
    leaguePages.set(url, { at: Date.now(), text });
    return { url, text };
}

/**
 * Import terminarza: gotowy plik (preset), strona ligi (league) albo wklejony tekst / CSV / JSON. dryRun = tylko podgląd.
 * Istniejące mecze są aktualizowane, typy graczy zostają (patrz services/fixtures.js).
 */
router.post('/schedule-import', wrap(async (req, res) => {
    const { preset, league, dryRun, removeMissing, teams } = req.body || {};
    let { text } = req.body || {};
    const season = await seasonOf(req);
    const names = Array.isArray(teams) && teams.length ? teams.map(t => String(t).trim()).filter(Boolean) : season.teams || [];
    let parsed, source = null;
    if (preset) {
        if (season.year !== Number(preset)) return res.status(400).json({ error: `To terminarz na ${preset}, a edytujesz sezon ${season.year}.` });
        const data = I.readPreset(preset);
        if (!data) return res.status(404).json({ error: `Nie ma gotowego terminarza na ${preset}.` });
        parsed = I.expandPreset(data);
    } else {
        if (league) {
            if (names.length < 2) return res.status(400).json({ error: 'Najpierw podaj drużyny sezonu — strona ligi używa samych skrótów.' });
            try { ({ text, url: source } = await leagueText(season.year, !!dryRun)); } catch (e) {
                return res.status(502).json({ error: `Nie udało się pobrać strony ligi (${e.message}). Otwórz ją w przeglądarce, skopiuj całą i wklej w polu „Wklej terminarz”.` });
            }
        }
        if (!String(text || '').trim()) return res.status(400).json({ error: 'Wklej terminarz.' });
        if (names.length < 2 && !/^\s*[[{]/.test(text)) return res.status(400).json({ error: 'Najpierw podaj drużyny sezonu — po nich rozpoznajemy mecze w tekście.' });
        parsed = I.parseSchedule(text, { year: season.year, teams: names, aliases: S.mapToObject(season.teamAliases) });
        if (source) parsed = { ...parsed, source };
    }
    const { matches, problems } = parsed;
    if (!matches.length) return res.status(400).json({ error: problems.length ? `Nie rozpoznano żadnego meczu. ${problems[0].reason}` : 'Nie rozpoznano żadnego meczu. Każdy mecz powinien mieć dwie drużyny i datę (w linii albo w nagłówku nad nim).', problems });

    const listTeams = S.uniqueTeams(matches);
    const regular = F.regularRoundsFor(listTeams.length);
    const audit = F.auditFixtures(matches, listTeams, regular);
    const summary = {
        matches: matches.length, rounds: [...new Set(matches.map(m => m.round))].length, tbc: matches.filter(m => m.timeTbc).length,
        teams: listTeams, missing: audit.missing.length, doubled: audit.doubled.length, clashes: audit.clashes
    };
    if (dryRun) {
        const rows = await X.previewSchedule(season, matches);
        const count = st => rows.filter(m => m.status === st).length;
        return res.json({
            message: `Rozpoznano ${matches.length} meczów w ${summary.rounds} kolejkach.`, problems,
            summary: { ...summary, added: count('new'), changed: count('changed'), locked: count('locked') },
            autoRounds: !!parsed.autoRounds, source: parsed.source || null, info: parsed.info || null,
            matches: rows.sort((a, b) => a.round - b.round || new Date(a.matchDate) - new Date(b.matchDate))
        });
    }
    const out = await X.applySchedule(season, matches, { removeMissing: !!removeMissing });
    res.json({
        message: `Terminarz ${season.year}: dodano ${out.added}, zaktualizowano ${out.updated}, bez zmian ${out.unchanged}`
            + (out.removed ? `, usunięto ${out.removed}${out.removedPredictions ? ` (z ${out.removedPredictions} typami)` : ''}` : '')
            + (out.kept.length ? `. Nie ruszono meczów po blokadzie: ${out.kept.join(', ')}` : '') + '.',
        ...out, summary
    });
}));

/** Godziny całej kolejki naraz (liga ogłasza je paczkami). To poprawka terminarza, a nie przełożenie meczu. */
router.post('/round-edit', wrap(async (req, res) => {
    const list = Array.isArray(req.body.matches) ? req.body.matches : [];
    if (!list.length) return res.status(400).json({ error: 'Brak meczów do zapisania.' });
    const season = await seasonOf(req);
    const lockMinutes = S.lockMinutesOf(season);
    const docs = [];
    for (const row of list) {
        const match = await Match.findById(row.matchId);
        if (!match || match.season !== season.year) return res.status(404).json({ error: 'Nie ma takiego meczu w tym sezonie.' });
        const date = row.matchDate ? I.parseDate(row.matchDate) : null;
        if (date && isNaN(date.getTime())) return res.status(400).json({ error: `Niepoprawna data: ${match.homeTeam} – ${match.awayTeam}.` });
        docs.push({ row, match, date });
    }
    let changed = 0;
    const frozen = [];
    for (const { row, match, date } of docs) {
        let dirty = false;
        if (date && !X.hasResult(match) && (date.getTime() !== new Date(match.matchDate).getTime() || match.isPostponed)) {
            if (X.reschedule(match, date, { lockMinutes, correction: true }).frozen) frozen.push(`${match.homeTeam} – ${match.awayTeam}`);
            dirty = true;
        }
        if (row.timeTbc !== undefined && !!row.timeTbc !== !!match.timeTbc) { match.timeTbc = !!row.timeTbc; dirty = true; }
        const kask = row.isMatchOfTheRound !== undefined && !!row.isMatchOfTheRound !== !!match.isMatchOfTheRound;
        if (kask) { match.isMatchOfTheRound = !!row.isMatchOfTheRound; dirty = true; }
        if (!dirty) continue;
        await match.save();
        if (kask) await recalcMatch(match, season);
        changed++;
    }
    res.json({
        message: changed ? `Zapisano zmiany w ${changed} ${changed === 1 ? 'meczu' : 'meczach'}${frozen.length ? `. Typy były już jawne, więc zostały zamrożone: ${frozen.join(', ')}` : ''}.` : 'Bez zmian.',
        changed, frozen
    });
}));

/** Złoty Kask w kolejkach, które go jeszcze nie mają. */
router.post('/kask-fill', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const { picked, mode } = await X.fillKask(season, req.body.mode === 'random' ? 'random' : 'hit');
    res.json({
        message: picked.length ? `Złoty Kask wybrany w ${picked.length} kolejkach (${mode === 'random' ? 'losowo' : 'mecze najwyżej notowanych drużyn'}). Każdy możesz zmienić.` : 'Każda otwarta kolejka ma już Złoty Kask.',
        picked, mode
    });
}));

/* ================= FAZA FINAŁOWA ================= */

router.get('/playoff-plan', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const matches = await Match.find({ season: season.year }).lean();
    const plan = planStage(season, matches, req.query.stage);
    const exists = matches.filter(m => plan.rounds.includes(Number(m.round))).length;
    res.json({ ...plan, exists, teams: season.teams || [] });
}));

/** Zapis dwumeczów: ties = [{ kind, home, away, leg1, leg2, tbc1, tbc2 }] - gospodarz dotyczy pierwszego meczu. */
router.post('/playoff-create', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const matches = await Match.find({ season: season.year }).lean();
    const fmt = F.formatOf(season);
    const base = req.body.stage === 'second' ? fmt.firstFinal + 2 : fmt.firstFinal;
    const ties = Array.isArray(req.body.ties) ? req.body.ties : [];
    if (!ties.length) return res.status(400).json({ error: 'Wybierz co najmniej jedną parę.' });
    const seen = new Set(), rows = [];
    for (const t of ties) {
        const home = String(t.home || ''), away = String(t.away || '');
        if (![home, away].every(x => (season.teams || []).includes(x))) return res.status(400).json({ error: 'Wybierz drużyny we wszystkich parach.' });
        if (home === away) return res.status(400).json({ error: `Drużyna nie może grać sama ze sobą: ${home}.` });
        if (seen.has(home) || seen.has(away)) return res.status(400).json({ error: `Drużyna jest w dwóch parach: ${seen.has(home) ? home : away}.` });
        seen.add(home); seen.add(away);
        const dates = [I.parseDate(t.leg1), I.parseDate(t.leg2)];
        if (dates.some(d => isNaN(d.getTime()))) return res.status(400).json({ error: `Podaj oba terminy: ${home} – ${away}.` });
        if (dates[1] <= dates[0]) return res.status(400).json({ error: `Rewanż ${home} – ${away} musi być po pierwszym meczu.` });
        const label = LABELS[t.kind] || String(t.label || 'Faza finałowa').slice(0, 60);
        rows.push({ round: base, homeTeam: home, awayTeam: away, matchDate: dates[0], timeTbc: !!t.tbc1, note: label });
        rows.push({ round: base + 1, homeTeam: away, awayTeam: home, matchDate: dates[1], timeTbc: !!t.tbc2, note: `${label} — rewanż` });
    }
    // rundy muszą mieć nazwę, inaczej ich mecze wliczyłyby się do tabeli ligi
    const names = S.stageNamesOf(season);
    const defaults = Object.values(F.defaultStageNames((season.teams || []).length));
    const offset = req.body.stage === 'second' ? 2 : 0;
    [0, 1].forEach(i => { if (!names[base + i]) names[base + i] = defaults[offset + i]; });
    season.stageNames = names;
    await season.save();

    let added = 0, skipped = 0;
    for (const r of rows) {
        if (matches.some(m => Number(m.round) === r.round && m.homeTeam === r.homeTeam && m.awayTeam === r.awayTeam)) { skipped++; continue; }
        await Match.create({ season: season.year, ...r });
        added++;
    }
    res.json({ message: `Dodano ${added} meczów fazy finałowej (rundy ${base} i ${base + 1})${skipped ? `, już były: ${skipped}` : ''}.`, added, skipped, rounds: [base, base + 1] });
}));

/* ================= OGŁOSZENIA ================= */

/** Pasek z ogłoszeniem na stronie głównej i w panelach graczy; push = dodatkowo powiadomienie do wszystkich. */
router.post('/announcement', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const text = String(req.body.text || '').trim().slice(0, 300);
    season.announcement = { text, at: text ? new Date() : null };
    await season.save();
    if (!text) return res.json({ message: 'Ogłoszenie usunięte.' });
    let sent = 0;
    if (req.body.push) {
        const players = await Player.find({ seasons: season.year, isActive: true }).lean();
        for (const p of players) sent += await push.notifyPlayer(p.nickname, { title: '📣 Wiadomość od organizatora', body: text, url: `/typuj.html?id=${p.token}`, tag: 'announcement' });
    }
    res.json({ message: `Ogłoszenie opublikowane${req.body.push ? (push.isConfigured() ? ` (powiadomienia: ${sent})` : ' — powiadomienia są wyłączone na serwerze') : ''}.`, sent });
}));

/* ================= EKSPORT I DZIENNIK ================= */

/** CSV dla Excela po polsku: średnik i BOM. Tekst zaczynający się od = + - @ dostaje apostrof (ochrona przed formułami). */
const cell = v => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : /^[=+\-@\t]/.test(String(v)) ? `'${v}` : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = rows => '\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n');

router.get('/export', wrap(async (req, res) => {
    const season = await seasonOf(req);
    const y = season.year;
    const what = String(req.query.what || 'ranking');
    const [matches, predictions, players, longTerms] = await Promise.all([
        Match.find({ season: y }).sort({ round: 1, matchDate: 1 }).lean(), Prediction.find({ season: y }).lean(),
        Player.find({ seasons: y }).lean(), LongTerm.find({ season: y }).lean()
    ]);
    const names = S.stageNamesOf(season);
    const roundName = r => names[r] || `Runda ${r}`;
    let rows;
    if (what === 'ranking') {
        const lt = Object.fromEntries(longTerms.map(l => [l.nickname, l]));
        rows = [['Miejsce', 'Gracz', 'Punkty', 'Za mecze', 'Typy sezonowe', 'Dokładne', 'Różnica', 'Zwycięzca', 'Pudła', 'Rozliczone typy', 'Średnia', 'Joker', 'Typ: mistrz', 'Typ: brąz', 'Typ: spadek'],
            ...S.buildPlayerStats({ players, predictions, matches, longTerms }).map(s => [s.position, s.nickname, s.points, s.matchPoints, s.longTermPoints, s.perfects, s.diffs, s.winners, s.misses, s.settled, s.avgPerMatch, s.jokerUsed ? s.jokerPoints : '',
                ...['champion', 'bronze', 'relegation'].map(k => (lt[s.nickname] || {})[k] || '')])];
    } else if (what === 'predictions') {
        const byId = S.indexMatches(matches);
        rows = [['Kolejka', 'Data', 'Gospodarz', 'Gość', 'Wynik', 'Gracz', 'Typ', 'Joker', 'Punkty', 'Kto wpisał'],
            ...predictions.filter(p => byId[p.matchId]).map(p => ({ p, m: byId[p.matchId] }))
                .sort((a, b) => a.m.round - b.m.round || new Date(a.m.matchDate) - new Date(b.m.matchDate) || a.p.nickname.localeCompare(b.p.nickname, 'pl'))
                .map(({ p, m }) => [roundName(m.round), fmtWhen(m.matchDate), m.homeTeam, m.awayTeam, X.hasResult(m) ? `${m.homeScore}:${m.awayScore}` : '', p.nickname, `${p.homePred}:${p.awayPred}`, p.usedJoker ? 'tak' : '', p.pointsEarned, p.source === 'admin' ? 'admin' : 'gracz'])];
    } else if (what === 'schedule') {
        rows = [['Kolejka', 'Data', 'Godzina', 'Gospodarz', 'Gość', 'Wynik', 'Złoty Kask', 'Uwagi'],
            ...matches.map(m => [m.round, X.dayOf(m.matchDate), m.timeTbc ? '' : new Date(m.matchDate).toLocaleTimeString('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit' }),
                m.homeTeam, m.awayTeam, X.hasResult(m) ? `${m.homeScore}:${m.awayScore}` : '', m.isMatchOfTheRound ? 'tak' : '', [m.isPostponed ? 'przełożony' : '', m.isWalkover ? 'walkower' : '', m.note].filter(Boolean).join(', ')])];
    } else return res.status(400).json({ error: 'Nieznany rodzaj eksportu.' });
    res.setHeader('Content-Disposition', `attachment; filename="typer-${what}-${y}.csv"`);
    res.type('text/csv; charset=utf-8').send(toCsv(rows));
}));

router.get('/log', wrap(async (req, res) => {
    const rows = await AdminLog.find().sort({ createdAt: -1 }).limit(200).lean();
    res.json(rows.map(r => ({ action: r.action, season: r.season, summary: r.summary, createdAt: r.createdAt })));
}));

module.exports = router;
