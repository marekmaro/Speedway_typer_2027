/* ------------------------------------------------------------------
   Zmiany w terminarzu: import, przekładanie meczów, Złoty Kask w kolejkach, zmiana nazwy drużyny.
   Zasada nadrzędna: typy graczy wiszą na _id meczu, więc aktualizacja terminarza ich nie rusza,
   a mecz z jawnymi typami (po blokadzie) nigdy nie otwiera się ponownie po cichu.
------------------------------------------------------------------- */
const { Season, Match, Prediction, LongTerm, ResultDraft } = require('../models/Database');
const S = require('./scoring');
const F = require('./format');

const hasResult = m => m.homeScore !== null && m.homeScore !== undefined;
const dayOf = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
const sameTeams = (a, b) => a.homeTeam === b.homeTeam && a.awayTeam === b.awayTeam;

/**
 * Nowy termin meczu (dokument Mongoose, bez zapisu).
 * - typy były już zablokowane, czyli jawne -> zostają zamrożone,
 * - "Przełożony z..." pokazujemy tylko przy prawdziwym przełożeniu: inny dzień, mecz bez terminu albo zmiana po blokadzie.
 *   Sama zmiana godziny (liga ogłasza je później) albo correction = poprawka terminarza, nie przełożenie.
 */
function reschedule(match, newDate, { lockMinutes, correction = false }) {
    const wasLocked = S.isLocked(match, lockMinutes) && !hasResult(match) && !match.predictionsFrozen;
    const moved = wasLocked || match.isPostponed || (!correction && dayOf(match.matchDate) !== dayOf(newDate));
    if (moved && !match.originalDate) match.originalDate = match.matchDate;
    match.matchDate = newDate;
    match.isPostponed = false; // jest nowy termin
    if (wasLocked) match.predictionsFrozen = true;
    return { frozen: wasLocked, moved };
}

/** Usuwa mecze razem z typami i draftami. */
async function removeMatches(season, matches) {
    const ids = matches.map(m => String(m._id));
    if (!ids.length) return { matches: 0, predictions: 0 };
    const preds = await Prediction.deleteMany({ season, matchId: { $in: ids } });
    await ResultDraft.deleteMany({ matchId: { $in: ids } });
    await Match.deleteMany({ _id: { $in: ids } });
    return { matches: ids.length, predictions: preds.deletedCount || 0 };
}

/** Drużyny sezonu po zmianie terminarza + domyślne nazwy rund dopasowane do ich liczby. */
async function syncTeams(season) {
    const matches = await Match.find({ season: season.year }).select('round homeTeam awayTeam').lean();
    const fromMatches = S.uniqueTeams(matches);
    const declared = season.teams || [];
    // pełny terminarz zastępuje listę (np. skład ligi z poprzedniego roku); fragment tylko ją uzupełnia
    season.teams = fromMatches.length >= declared.length ? fromMatches
        : [...new Set([...declared, ...fromMatches])].sort((a, b) => a.localeCompare(b, 'pl'));
    F.refreshStageNames(season, matches);
    await season.save();
    return matches;
}

/** Mecz z bazy odpowiadający pozycji z listy: ta sama runda, a w rundzie zasadniczej wystarczy para gospodarz-gość. */
function findExisting(existing, m, regular, used) {
    const free = e => !used.has(String(e._id)) && sameTeams(e, m);
    return existing.find(e => free(e) && Number(e.round) === m.round)
        || (m.round <= regular ? existing.find(e => free(e) && Number(e.round) <= regular) : null) || null;
}

/**
 * Pary [pozycja z listy, mecz z bazy albo null] - każdy mecz z bazy najwyżej raz.
 * autoRounds: lista nie miała numerów kolejek (nadał je importer), więc szukamy po parze drużyn i najbliższej dacie,
 * a mecz z bazy zostaje w swojej kolejce.
 */
function pairWithExisting(existing, list, { autoRounds = false } = {}) {
    const regular = F.regularRoundsFor(S.uniqueTeams(list).length);
    const used = new Set();
    const gap = (e, m) => Math.abs(new Date(e.matchDate) - new Date(m.matchDate));
    return list.map(m => {
        const cur = autoRounds
            ? existing.filter(e => !used.has(String(e._id)) && sameTeams(e, m)).sort((a, b) => gap(a, m) - gap(b, m))[0] || null
            : findExisting(existing, m, regular, used);
        if (!cur) return [m, null];
        used.add(String(cur._id));
        return [autoRounds ? { ...m, round: Number(cur.round) } : m, cur];
    });
}

/** Co lista zmieni w istniejącym meczu. Bez zapisu - tej samej decyzji używa podgląd i zapis. */
function compareWith(cur, m, lockMinutes) {
    const date = new Date(m.matchDate);
    if (hasResult(cur) || (cur.originalDate && dayOf(cur.originalDate) === dayOf(date))) return { status: 'same' };
    const keepHour = !!m.timeTbc && !cur.timeTbc && dayOf(cur.matchDate) === dayOf(date) && !cur.isPostponed;
    const dateChanged = !keepHour && (date.getTime() !== new Date(cur.matchDate).getTime() || !!cur.isPostponed);
    if (dateChanged && S.isLocked(cur, lockMinutes)) return { status: 'locked' };
    const tbcChanged = !keepHour && !!cur.timeTbc !== !!m.timeTbc;
    const roundChanged = Number(cur.round) !== m.round;
    const kaskChanged = m.isMatchOfTheRound !== undefined && !!cur.isMatchOfTheRound !== !!m.isMatchOfTheRound;
    const noteChanged = !!m.note && m.note !== cur.note;
    return {
        status: dateChanged || tbcChanged || roundChanged || kaskChanged || noteChanged ? 'changed' : 'same',
        date, dateChanged, tbcChanged, roundChanged, kaskChanged, noteChanged
    };
}

/** Podgląd importu: każda pozycja listy ze stanem new / changed / same / locked (i obecnym terminem). */
async function previewSchedule(season, list, opts = {}) {
    const lockMinutes = S.lockMinutesOf(season);
    const existing = await Match.find({ season: season.year }).lean();
    return pairWithExisting(existing, list, opts).map(([m, cur]) => (cur
        ? { ...m, status: compareWith(cur, m, lockMinutes).status, was: { matchDate: cur.matchDate, timeTbc: !!cur.timeTbc } }
        : { ...m, status: 'new' }));
}

/**
 * Wgranie listy meczów do sezonu (import, gotowy terminarz). Można powtarzać dowolnie często:
 * istniejące mecze są aktualizowane po parze drużyn, typy zostają.
 * - mecz z wynikiem i mecz po blokadzie nie są ruszane,
 * - import bez godziny nie kasuje godziny już potwierdzonej na ten sam dzień,
 * - mecz przełożony zostaje w nowym terminie, gdy lista zna tylko ten pierwotny,
 * - removeMissing usuwa mecze rundy zasadniczej, których nie ma na liście (bez wyniku).
 */
async function applySchedule(season, list, { removeMissing = false, autoRounds = false } = {}) {
    const lockMinutes = S.lockMinutesOf(season);
    const existing = await Match.find({ season: season.year });
    const regular = F.regularRoundsFor(S.uniqueTeams(list).length);
    const used = new Set();
    const out = { added: 0, updated: 0, unchanged: 0, kept: [], removed: 0, removedPredictions: 0 };

    for (const [m, cur] of pairWithExisting(existing, list, { autoRounds })) {
        if (!cur) {
            await Match.create({
                season: season.year, round: m.round, homeTeam: m.homeTeam, awayTeam: m.awayTeam, matchDate: new Date(m.matchDate),
                timeTbc: !!m.timeTbc, isMatchOfTheRound: !!m.isMatchOfTheRound, note: m.note || ''
            });
            out.added++;
            continue;
        }
        used.add(String(cur._id));
        const c = compareWith(cur, m, lockMinutes);
        if (c.status === 'same') { out.unchanged++; continue; }
        if (c.status === 'locked') { out.kept.push(`${cur.homeTeam} – ${cur.awayTeam}`); continue; }
        if (c.dateChanged) reschedule(cur, c.date, { lockMinutes, correction: true });
        if (c.tbcChanged) cur.timeTbc = !!m.timeTbc;
        if (c.roundChanged) cur.round = m.round;
        if (c.kaskChanged) cur.isMatchOfTheRound = !!m.isMatchOfTheRound;
        if (c.noteChanged) cur.note = m.note;
        await cur.save();
        out.updated++;
    }

    if (removeMissing) {
        const extra = existing.filter(e => !used.has(String(e._id)) && Number(e.round) <= regular && !hasResult(e));
        const gone = await removeMatches(season.year, extra);
        out.removed = gone.matches;
        out.removedPredictions = gone.predictions;
    }
    await syncTeams(season);
    return out;
}

/**
 * Złoty Kask w kolejkach, które go jeszcze nie mają (i nie ruszyły).
 * mode "hit": mecz drużyn najwyżej w tabeli (na starcie sezonu - w tabeli poprzedniego), "random": losowo.
 */
async function fillKask(season, mode = 'hit') {
    const matches = await Match.find({ season: season.year });
    const lockMinutes = S.lockMinutesOf(season);
    let table = S.buildStandings(matches, season.teams, S.playoffRoundsOf(season), season.standingsAdjustments);
    if (!table.some(t => t.matches)) {
        const prev = await Season.findOne({ year: season.year - 1 });
        table = prev ? S.buildStandings(await Match.find({ season: prev.year }).lean(), prev.teams, S.playoffRoundsOf(prev), prev.standingsAdjustments) : [];
        if (!table.some(t => t.matches)) mode = 'random';
    }
    const pos = {};
    table.forEach((t, i) => { pos[t.name] = i + 1; });
    const rank = m => (pos[m.homeTeam] || 99) + (pos[m.awayTeam] || 99);

    const picked = [];
    for (const round of [...new Set(matches.map(m => Number(m.round)))].sort((a, b) => a - b)) {
        const ms = matches.filter(m => Number(m.round) === round);
        if (ms.some(m => m.isMatchOfTheRound || S.isLocked(m, lockMinutes))) continue;
        const pool = ms.filter(m => !m.voidPredictions);
        if (!pool.length) continue;
        const pick = mode === 'random' ? pool[Math.floor(Math.random() * pool.length)] : [...pool].sort((a, b) => rank(a) - rank(b))[0];
        pick.isMatchOfTheRound = true;
        await pick.save();
        picked.push({ round, homeTeam: pick.homeTeam, awayTeam: pick.awayTeam });
    }
    return { picked, mode };
}

/** Zmiana nazwy drużyny w całym sezonie (np. nowy sponsor w trakcie rozgrywek): mecze, typy sezonowe, korekty, aliasy. */
async function renameTeam(season, from, to) {
    const y = season.year;
    const swap = t => (t === from ? to : t);
    season.teams = (season.teams || []).map(swap).sort((a, b) => a.localeCompare(b, 'pl'));
    const r = season.results || {};
    season.results = { champion: swap(r.champion || ''), bronze: swap(r.bronze || ''), relegation: swap(r.relegation || '') };
    season.standingsAdjustments = (season.standingsAdjustments || []).map(a => ({ team: swap(a.team), points: a.points, reason: a.reason }));
    const aliases = S.mapToObject(season.teamAliases);
    if (aliases[from]) { aliases[to] = aliases[from]; delete aliases[from]; season.teamAliases = S.objectToMap(aliases); }
    // najpierw kontrola sezonu, potem mecze: odrzucona nazwa nie może zostawić terminarza zmienionego w połowie.
    // Sezon zapisujemy na końcu, więc po zerwaniu połączenia zmianę można po prostu powtórzyć.
    if (season.validate) await season.validate();
    const home = await Match.updateMany({ season: y, homeTeam: from }, { $set: { homeTeam: to } });
    const away = await Match.updateMany({ season: y, awayTeam: from }, { $set: { awayTeam: to } });
    for (const field of ['champion', 'bronze', 'relegation']) {
        await LongTerm.updateMany({ season: y, [field]: from }, { $set: { [field]: to } });
    }
    await season.save();
    return (home.modifiedCount || 0) + (away.modifiedCount || 0);
}

module.exports = { pairWithExisting, compareWith, reschedule, removeMatches, syncTeams, applySchedule, previewSchedule, fillKask, renameTeam, hasResult, dayOf };
