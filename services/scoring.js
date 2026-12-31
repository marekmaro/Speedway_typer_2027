/* ------------------------------------------------------------------
   Cała matematyka typera w jednym miejscu, bez mongoose.
   Te same funkcje liczą punkty na serwerze i budują tabele do API,
   więc frontend nigdy nie policzy niczego inaczej niż baza.
------------------------------------------------------------------- */
const { DEFAULT_SCORING, DEFAULT_LOCK_HOURS, DEFAULT_LOCK_MINUTES } = require('../config');

const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;

function scoringOf(season) {
    const s = (season && season.scoring) || {};
    return { ...DEFAULT_SCORING, ...JSON.parse(JSON.stringify(s)) };
}

// Klucz mapy w Mongo nie może zawierać kropki, a nazwa drużyny może ("Klub Sp. z o.o. Toruń").
// Zapisujemy ją jako podobny znak i zamieniamy z powrotem przy odczycie.
const DOT = '\uFF0E';

/** Pole typu Map jako zwykły obiekt (Mongo zwraca Map, kopia zapasowa zwykły obiekt). */
function mapToObject(m) {
    if (!m) return {};
    let entries;
    if (m instanceof Map || typeof m.entries === 'function') {
        try { entries = [...m]; } catch (e) { return {}; }
    } else entries = Object.entries(m);
    return Object.fromEntries(entries.map(([k, v]) => [String(k).split(DOT).join('.'), v]));
}

/** Obiekt { nazwa drużyny: ... } do zapisania w polu typu Map. */
function objectToMap(obj) {
    return Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k.split('.').join(DOT), v]));
}

/** Nazwy rund jako zwykły obiekt. */
function stageNamesOf(season) {
    return mapToObject(season && season.stageNames);
}

/** Kolejki fazy finałowej = te, które mają własną nazwę. */
function playoffRoundsOf(season) {
    return Object.keys(stageNamesOf(season)).map(Number).filter(n => !isNaN(n));
}

/**
 * Ile minut przed pierwszym biegiem zamyka się typowanie.
 * v3 trzyma to w lockMinutes; sezony z v2 mają tylko lockHours (domyślnie 24 h).
 */
function lockMinutesOf(season) {
    if (season && season.lockMinutes !== null && season.lockMinutes !== undefined && !isNaN(Number(season.lockMinutes))) {
        return Math.max(0, Number(season.lockMinutes));
    }
    if (season && season.lockHours) return Number(season.lockHours) * 60;
    return season ? DEFAULT_LOCK_HOURS * 60 : DEFAULT_LOCK_MINUTES;
}

/** Moment zamknięcia typów dla meczu (timestamp w ms). */
function lockTime(match, lockMinutes) {
    return new Date(match.matchDate).getTime() - lockMinutes * MINUTE;
}

/**
 * Czy typy na mecz są zamknięte.
 * - predictionsFrozen: mecz przełożony już po blokadzie - typy były jawne, więc nie wolno ich zmieniać,
 *   nawet jeśli nowa data jest za tydzień,
 * - isPostponed (termin nieznany) bez zamrożenia: przełożony PRZED blokadą - stara data nic nie znaczy,
 *   typy zostają ukryte i otwarte do ustalenia nowego terminu.
 */
function isLocked(match, lockMinutes, now = Date.now()) {
    if (match.predictionsFrozen) return true;
    if (match.homeScore !== null && match.homeScore !== undefined) return true;
    if (match.isPostponed) return false;
    return now >= lockTime(match, lockMinutes);
}

/**
 * Kiedy zamykają się typy sezonowe (blokada pierwszego meczu sezonu) - timestamp albo null bez terminarza.
 * Mecz zamrożony po blokadzie liczy się z PIERWOTNYM terminem: przełożenie inauguracji przez deszcz
 * nie może ponownie otworzyć typów sezonowych, które wszyscy już widzieli.
 */
function longTermLockAt(matches, lockMinutes) {
    const times = (matches || [])
        .map(m => new Date(m.predictionsFrozen && m.originalDate ? m.originalDate : m.matchDate).getTime())
        .filter(t => !isNaN(t));
    return times.length ? Math.min(...times) - lockMinutes * MINUTE : null;
}

/** Czy typy na ten mecz są rozliczane (jest wynik i mecz nie jest anulowany/walkowerem). */
function isSettled(match) {
    return !!match && match.homeScore !== null && match.homeScore !== undefined && !match.voidPredictions;
}

/**
 * Rodzaj trafienia. tolerance (punktacja sezonu, diffTolerance) - o ile różnica typu może się różnić
 * od różnicy meczu, żeby wciąż liczyć się jako "zwycięzca + różnica" (0 = co do punktu).
 */
function outcomeOf(homePred, awayPred, homeScore, awayScore, tolerance = 0) {
    if ([homePred, awayPred, homeScore, awayScore].some(v => v === null || v === undefined)) return null;
    if (homePred === homeScore && awayPred === awayScore) return 'exact';
    const predDiff = homePred - awayPred, actDiff = homeScore - awayScore;
    if (Math.sign(predDiff) !== Math.sign(actDiff)) return 'miss';
    return Math.abs(Math.abs(predDiff) - Math.abs(actDiff)) <= (Number(tolerance) || 0) ? 'diff' : 'winner';
}

/**
 * Punktacja jednego typu.
 * 5  - dokładny wynik
 * 3  - dobry zwycięzca + różnica punktowa (dokładna albo w granicach tolerancji sezonu)
 * 2  - dobry zwycięzca
 * 0  - pudło
 * +1 - Złoty Kask (tylko przy 5 lub 3 pkt)
 * x2 - Joker (mnoży dorobek razem z bonusem, czyli max 12 pkt)
 */
function calculatePoints(homePred, awayPred, homeScore, awayScore, usedJoker, isMotr, scoring = DEFAULT_SCORING) {
    const outcome = outcomeOf(homePred, awayPred, homeScore, awayScore, scoring.diffTolerance);
    if (outcome === null) return null;

    let points = { exact: scoring.exact, diff: scoring.diff, winner: scoring.winner, miss: 0 }[outcome];
    if (isMotr && points >= scoring.diff && points > 0) points += scoring.motrBonus;
    if (usedJoker) points *= scoring.jokerMultiplier;
    return points;
}

/** Punkty + rodzaj trafienia dla typu na konkretny mecz (uwzględnia anulowanie). */
function settle(pred, match, scoring) {
    if (!isSettled(match)) return { pointsEarned: null, outcome: null };
    return {
        pointsEarned: calculatePoints(pred.homePred, pred.awayPred, match.homeScore, match.awayScore, pred.usedJoker, match.isMatchOfTheRound, scoring),
        outcome: outcomeOf(pred.homePred, pred.awayPred, match.homeScore, match.awayScore, (scoring || DEFAULT_SCORING).diffTolerance)
    };
}

/** Bilans podanych meczów: 2 pkt za zwycięstwo, 1 za remis, +1 bonusowy za wygrany dwumecz. */
function tally(played, ensure) {
    const pairs = {};
    played.forEach(m => {
        const h = ensure(m.homeTeam), a = ensure(m.awayTeam);
        h.matches++; a.matches++;
        h.smallFor += m.homeScore; h.smallAgainst += m.awayScore;
        a.smallFor += m.awayScore; a.smallAgainst += m.homeScore;

        if (m.homeScore > m.awayScore) { h.points += 2; h.wins++; a.losses++; h.form.push('W'); a.form.push('L'); }
        else if (m.homeScore < m.awayScore) { a.points += 2; a.wins++; h.losses++; a.form.push('W'); h.form.push('L'); }
        else { h.points += 1; a.points += 1; h.draws++; a.draws++; h.form.push('D'); a.form.push('D'); }

        const key = [m.homeTeam, m.awayTeam].sort().join('###');
        (pairs[key] = pairs[key] || []).push(m);
    });

    // Punkt bonusowy za wygrany dwumecz (suma małych punktów). Drużyna, która przegrała walkowerem
    // któryś z tych meczów, bonusu nie dostaje (regulamin DMP).
    Object.values(pairs).forEach(group => {
        if (group.length !== 2) return;
        const [t1, t2] = [group[0].homeTeam, group[0].awayTeam];
        const small = t => group.reduce((sum, m) => sum + (m.homeTeam === t ? m.homeScore : m.awayScore), 0);
        const gaveUp = t => group.some(m => m.isWalkover && (m.homeTeam === t ? m.homeScore < m.awayScore : m.awayScore < m.homeScore));
        const s1 = small(t1), s2 = small(t2);
        const winner = s1 > s2 ? t1 : s2 > s1 ? t2 : null;
        if (winner && !gaveUp(winner)) { const w = ensure(winner); w.points += 1; w.bonus += 1; }
    });
}

const blankTeam = t => ({ name: t, matches: 0, wins: 0, draws: 0, losses: 0, points: 0, bonus: 0, adjustment: 0, adjustmentNotes: [], smallFor: 0, smallAgainst: 0, form: [] });

/**
 * Kolejność drużyn z równą liczbą punktów (art. 704 regulaminu DMP):
 * 1) punkty z meczów między tymi drużynami ("mała tabela", razem z bonusem), 2) małe punkty w tych meczach,
 * 3) małe punkty ze wszystkich meczów. W trakcie sezonu drużyny mają różną liczbę meczów, więc w punkcie 3
 * porównujemy najpierw różnicę - przy równej liczbie meczów kolejność wychodzi ta sama.
 */
function breakTies(sorted, played) {
    const out = [];
    for (let i = 0; i < sorted.length;) {
        let j = i;
        while (j < sorted.length && sorted[j].points === sorted[i].points) j++;
        const group = sorted.slice(i, j);
        if (group.length > 1) {
            const mini = {};
            group.forEach(t => { mini[t.name] = blankTeam(t.name); });
            tally(played.filter(m => mini[m.homeTeam] && mini[m.awayTeam]), t => mini[t]);
            const small = t => mini[t.name].smallFor - mini[t.name].smallAgainst;
            group.sort((a, b) => mini[b.name].points - mini[a.name].points || small(b) - small(a)
                || b.diff - a.diff || b.smallFor - a.smallFor || a.name.localeCompare(b.name, 'pl'));
        }
        out.push(...group);
        i = j;
    }
    return out;
}

/**
 * Tabela ligowa rundy zasadniczej.
 * playoffRounds - kolejki fazy finałowej, które NIE wchodzą do tabeli
 * (domyślnie te, które mają własną nazwę w ustawieniach sezonu).
 * adjustments - ręczne korekty admina [{ team, points, reason }].
 */
function buildStandings(matches, teams, playoffRounds = [], adjustments = []) {
    const list = teams && teams.length ? teams : uniqueTeams(matches);
    const table = {};
    list.forEach(t => { table[t] = blankTeam(t); });
    const ensure = t => (table[t] = table[t] || blankTeam(t));

    const skip = new Set((playoffRounds || []).map(Number));
    const played = matches
        .filter(m => m.homeScore !== null && m.homeScore !== undefined && m.awayScore !== null && !skip.has(Number(m.round)))
        .sort((a, b) => new Date(a.matchDate) - new Date(b.matchDate));
    tally(played, ensure);

    (adjustments || []).forEach(adj => {
        if (!adj || !adj.team || !Number(adj.points)) return;
        const t = ensure(adj.team);
        t.points += Number(adj.points);
        t.adjustment += Number(adj.points);
        if (adj.reason) t.adjustmentNotes.push(`${adj.points > 0 ? '+' : ''}${adj.points}: ${adj.reason}`);
    });

    const rows = Object.values(table)
        .map(t => ({ ...t, diff: t.smallFor - t.smallAgainst, form: t.form.slice(-5) }))
        .sort((a, b) => b.points - a.points);
    return breakTies(rows, played);
}

function uniqueTeams(matches) {
    const set = new Set();
    matches.forEach(m => { set.add(m.homeTeam); set.add(m.awayTeam); });
    return [...set].sort((a, b) => a.localeCompare(b, 'pl'));
}

/** Mapa _id -> mecz. */
function indexMatches(matches) {
    const byId = {};
    (matches || []).forEach(m => { byId[String(m._id)] = m; });
    return byId;
}

/** Rodzaj trafienia: z pola outcome (v3, liczone przy rozliczeniu z punktacją sezonu) albo wyliczony z wyniku (stare dane). */
function outcomeFor(pred, match, tolerance = 0) {
    return pred.outcome || outcomeOf(pred.homePred, pred.awayPred, match.homeScore, match.awayScore, tolerance);
}

/**
 * Kryteria rankingu z regulaminu: punkty, potem dokładne trafienia, potem trafienia różnicy.
 * Jedno źródło prawdy dla rankingu sezonu, pozycji po kolejkach i rankingu wszech czasów.
 */
const RANK_KEYS = ['points', 'perfects', 'diffs'];
function compareRank(a, b) {
    for (const k of RANK_KEYS) {
        const d = (b[k] || 0) - (a[k] || 0);
        if (d) return d;
    }
    return 0;
}
const sortRanking = list => list.sort((a, b) => compareRank(a, b) || String(a.nickname).localeCompare(String(b.nickname), 'pl'));

/** Pozycje: ex aequo TYLKO przy pełnym remisie we wszystkich kryteriach. Lista musi być posortowana. */
function assignPositions(sorted, cmp = compareRank) {
    sorted.forEach((s, i) => {
        s.position = i > 0 && cmp(sorted[i - 1], s) === 0 ? sorted[i - 1].position : i + 1;
    });
    return sorted;
}

/**
 * Który z nadmiarowych Jokerów gracza zostaje: najpierw ten już wykorzystany (mecz po blokadzie, najwcześniejszy),
 * dopiero potem ostatnio postawiony. Joker na anulowanym meczu ustępuje każdemu innemu.
 */
function keepJoker(jokers, byId, lockMinutes, now = Date.now()) {
    const rank = p => { const m = byId[p.matchId]; return !m || m.voidPredictions ? 2 : isLocked(m, lockMinutes, now) ? 0 : 1; };
    const at = p => new Date((byId[p.matchId] || {}).matchDate || 0).getTime();
    return [...jokers].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? at(a) - at(b) : new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)))[0] || null;
}

/**
 * Jak typowała grupa: ilu na gospodarzy / remis / gości i średni typ. Zwraca null, gdy typów jest mniej niż dwa.
 * Wołać tylko dla meczów po blokadzie - wcześniej to byłaby podpowiedź.
 */
function groupTips(preds) {
    const list = (preds || []).filter(p => Number.isFinite(p.homePred) && Number.isFinite(p.awayPred));
    if (list.length < 2) return null;
    const count = fn => list.filter(fn).length;
    const mean = key => list.reduce((n, p) => n + p[key], 0) / list.length;
    const total = Math.round(mean('homePred') + mean('awayPred')), avgHome = Math.round(mean('homePred'));
    return {
        n: list.length, home: count(p => p.homePred > p.awayPred), draw: count(p => p.homePred === p.awayPred), away: count(p => p.homePred < p.awayPred),
        avgHome, avgAway: total - avgHome, jokers: count(p => p.usedJoker)
    };
}

/** { id meczu: podsumowanie } dla meczów, w których typy są już jawne. */
function groupTipsByMatch(predictions, matches, lockMinutes, now = Date.now()) {
    const open = new Set(matches.filter(m => !m.voidPredictions && isLocked(m, lockMinutes, now)).map(m => String(m._id)));
    const byMatch = {};
    predictions.forEach(p => { if (open.has(p.matchId)) (byMatch[p.matchId] = byMatch[p.matchId] || []).push(p); });
    return Object.fromEntries(Object.entries(byMatch).map(([id, list]) => [id, groupTips(list)]).filter(([, t]) => t));
}

/**
 * Klasyfikacja typerów.
 * Zwraca posortowaną listę z punktami, snajperkami, formą i statystyką rund.
 * Złożoność O(typy + mecze) - jedno przejście, bez zapytań do bazy.
 */
function buildPlayerStats({ players, predictions, matches, longTerms, lockMinutes = null }) {
    const byId = indexMatches(matches);
    // Joker na meczu przed blokadą to tajemnica gracza (jak typ) i można go jeszcze przenieść - nie jest zużyty.
    const jokerSpent = m => !!m && !m.voidPredictions && (lockMinutes === null || isLocked(m, lockMinutes));

    const stats = {};
    const ensure = nick => {
        if (!stats[nick]) stats[nick] = {
            nickname: nick, points: 0, matchPoints: 0, longTermPoints: 0,
            perfects: 0, diffs: 0, winners: 0, misses: 0, filled: 0, settled: 0,
            jokerUsed: false, jokerPending: false, jokerPoints: 0,
            byRound: {}, byRoundExact: {}, byRoundDiff: {}, bestRound: { round: null, points: 0 }, form: []
        };
        return stats[nick];
    };
    (players || []).forEach(p => ensure(p.nickname));

    (predictions || []).forEach(pr => {
        const s = ensure(pr.nickname);
        const m = byId[pr.matchId];
        s.filled++;
        // Joker na anulowanym meczu wraca do gracza
        if (pr.usedJoker && jokerSpent(m)) { s.jokerUsed = true; s.jokerPending = !isSettled(m); }
        if (!isSettled(m)) return;
        s.settled++;
        const pts = pr.pointsEarned || 0;
        s.points += pts;
        s.matchPoints += pts;
        if (pr.usedJoker) s.jokerPoints = pts;

        const o = outcomeFor(pr, m);
        if (o === 'exact') s.perfects++;
        else if (o === 'diff') s.diffs++;
        else if (o === 'winner') s.winners++;
        else s.misses++;

        s.byRound[m.round] = (s.byRound[m.round] || 0) + pts;
        if (o === 'exact') s.byRoundExact[m.round] = (s.byRoundExact[m.round] || 0) + 1;
        if (o === 'diff') s.byRoundDiff[m.round] = (s.byRoundDiff[m.round] || 0) + 1;
    });

    (longTerms || []).forEach(lt => {
        const s = ensure(lt.nickname);
        s.longTermPoints = lt.pointsEarned || 0;
        s.points += lt.pointsEarned || 0;
    });

    Object.values(stats).forEach(s => {
        const rounds = Object.keys(s.byRound).map(Number).sort((a, b) => a - b);
        rounds.forEach(r => {
            if (s.byRound[r] > s.bestRound.points) s.bestRound = { round: r, points: s.byRound[r] };
        });
        s.form = rounds.slice(-5).map(r => ({ round: r, points: s.byRound[r] }));
        s.avgPerMatch = s.settled ? Math.round((s.matchPoints / s.settled) * 100) / 100 : 0;
        s.hitRate = s.settled ? Math.round(((s.settled - s.misses) / s.settled) * 100) : 0;
    });

    return assignPositions(sortRanking(Object.values(stats)));
}

/** Zwycięzcy poszczególnych rund - fajna statystyka do rankingu. */
function buildRoundWinners(stats, matches) {
    const rounds = [...new Set(matches.filter(isSettled).map(m => m.round))].sort((a, b) => a - b);
    return rounds.map(r => {
        const scores = stats
            .map(s => ({ nickname: s.nickname, points: s.byRound[r] || 0 }))
            .filter(s => s.points > 0)
            .sort((a, b) => b.points - a.points);
        const top = scores.length ? scores[0].points : 0;
        // complete = wszystkie mecze kolejki rozliczone (albo anulowane) - dopiero wtedy zwycięzca jest ostateczny
        const complete = matches.filter(m => m.round === r).every(m => m.voidPredictions || (m.homeScore !== null && m.homeScore !== undefined));
        return { round: r, points: top, winners: scores.filter(s => s.points === top).map(s => s.nickname), complete };
    }).filter(r => r.winners.length);
}

/**
 * Finał sezonu: Mistrz Typera i podium. Tylko gdy admin zamknął sezon - wcześniej lider jest tylko liderem.
 * Ex aequo (pełny remis we wszystkich kryteriach rankingu) = kilku mistrzów, a podium może mieć więcej niż 3 osoby.
 */
function buildFinale(season, stats) {
    if (!season || !season.isFinished) return null;
    const podium = stats.filter(s => s.points > 0 && s.position <= 3) // medal za 0 pkt nie przysługuje
        .map(s => ({ nickname: s.nickname, position: s.position, points: s.points, perfects: s.perfects, diffs: s.diffs }));
    const champions = podium.filter(s => s.position === 1).map(s => s.nickname);
    if (!champions.length) return null;
    const ws = season.winnerSurprise || {};
    return {
        year: season.year,
        champions,
        podium,
        hasSurprise: !!(ws.prize || ws.message),
        revealed: (ws.revealedBy || []).filter(n => champions.includes(n))
    };
}

/**
 * Przebieg sezonu kolejka po kolejce: punkty w kolejce, suma narastająco i miejsce po kolejce.
 * Źródło wykresu formy i "drogi w tabeli". Bez typów długoterminowych (rozliczane na końcu).
 */
function buildRoundProgress(stats, matches) {
    const rounds = [...new Set(matches.filter(isSettled).map(m => Number(m.round)))].sort((a, b) => a - b);
    const cum = {}, series = {};
    stats.forEach(s => { cum[s.nickname] = { nickname: s.nickname, points: 0, perfects: 0, diffs: 0 }; series[s.nickname] = []; });
    const byNick = {};
    stats.forEach(s => { byNick[s.nickname] = s; });

    rounds.forEach(r => {
        stats.forEach(s => {
            const c = cum[s.nickname];
            c.points += s.byRound[r] || 0;
            c.perfects += (s.byRoundExact || {})[r] || 0;
            c.diffs += (s.byRoundDiff || {})[r] || 0;
        });
        // te same kryteria co w rankingu sezonu (punkty, dokładne, różnice)
        const ordered = assignPositions(sortRanking(Object.values(cum).map(c => ({ ...c }))));
        ordered.forEach(o => {
            series[o.nickname].push({ round: r, points: byNick[o.nickname].byRound[r] || 0, total: o.points, position: o.position });
        });
    });
    return { rounds, series };
}

/**
 * Pojedynek dwóch typerów na meczach, które obaj wytypowali i które są rozliczone.
 * Zwraca bilans (wygrane / remisy / porażki meczowe) i listę meczów.
 */
function buildH2H(nickA, nickB, predictions, matches) {
    const byId = indexMatches(matches);
    const mine = {}, theirs = {};
    (predictions || []).forEach(p => {
        if (p.nickname === nickA) mine[p.matchId] = p;
        else if (p.nickname === nickB) theirs[p.matchId] = p;
    });
    const rows = [];
    const sum = { pointsA: 0, pointsB: 0, winsA: 0, winsB: 0, draws: 0, exactA: 0, exactB: 0 };
    Object.keys(mine).forEach(id => {
        const m = byId[id];
        if (!theirs[id] || !isSettled(m)) return;
        const pa = mine[id], pb = theirs[id];
        const ptsA = pa.pointsEarned || 0, ptsB = pb.pointsEarned || 0;
        sum.pointsA += ptsA; sum.pointsB += ptsB;
        if (ptsA > ptsB) sum.winsA++; else if (ptsB > ptsA) sum.winsB++; else sum.draws++;
        if (outcomeFor(pa, m) === 'exact') sum.exactA++;
        if (outcomeFor(pb, m) === 'exact') sum.exactB++;
        rows.push({
            matchId: id, season: m.season, round: m.round, matchDate: m.matchDate,
            homeTeam: m.homeTeam, awayTeam: m.awayTeam, homeScore: m.homeScore, awayScore: m.awayScore,
            a: { homePred: pa.homePred, awayPred: pa.awayPred, points: ptsA, joker: !!pa.usedJoker },
            b: { homePred: pb.homePred, awayPred: pb.awayPred, points: ptsB, joker: !!pb.usedJoker }
        });
    });
    rows.sort((x, y) => new Date(y.matchDate) - new Date(x.matchDate));
    return { a: nickA, b: nickB, matches: rows.length, ...sum, rows };
}

/**
 * Ranking wszech czasów ze wszystkich sezonów.
 * seasons: [{ year, isFinished, stats }] - stats to wynik buildPlayerStats danego sezonu.
 */
function buildAllTime(seasons) {
    const all = {};
    (seasons || []).forEach(({ year, isFinished, stats }) => {
        (stats || []).forEach(s => {
            if (!s.settled && !s.points) return;
            const a = all[s.nickname] = all[s.nickname] || {
                nickname: s.nickname, points: 0, settled: 0, perfects: 0, diffs: 0, winners: 0, misses: 0,
                seasons: [], titles: [], podiums: 0, bestFinish: null
            };
            a.points += s.points; a.settled += s.settled;
            a.perfects += s.perfects; a.diffs += s.diffs; a.winners += s.winners; a.misses += s.misses;
            a.seasons.push(year);
            if (isFinished && s.points > 0) { // te same zasady co podium w buildFinale
                if (s.position === 1) a.titles.push(year);
                if (s.position <= 3) a.podiums++;
                if (a.bestFinish === null || s.position < a.bestFinish) a.bestFinish = s.position;
            }
        });
    });
    const list = Object.values(all).map(a => ({
        ...a,
        seasons: a.seasons.sort((x, y) => x - y),
        avgPerMatch: a.settled ? Math.round((a.points / a.settled) * 100) / 100 : 0,
        hitRate: a.settled ? Math.round(((a.settled - a.misses) / a.settled) * 100) : 0
    }));
    return assignPositions(sortRanking(list));
}

/**
 * Puchar Typerów liczony na bieżąco z typów (pary z autoScore), więc po korekcie wyniku meczu
 * drabinka aktualizuje się sama. Rozstrzygnięcie dopiero, gdy cała kolejka jest rozliczona.
 * Remis (regulamin): więcej dokładnych trafień w tej kolejce, potem mniejsza łączna pomyłka
 * (suma |typ - wynik| gospodarzy i gości; mecz bez typu = CUP_MISSING_ERROR), a dopiero gdy i to
 * równe - wyżej rozstawiony gracz (player1; generator stawia tam lepszego w rankingu).
 * Symulacja (npm run symulacja) pokazała, że bez "pomyłki" co trzeci pojedynek rozstrzygało rozstawienie.
 */
const CUP_MISSING_ERROR = 90;
function buildCupResults(cupMatches, predictions, matches) {
    const settledByRound = {};
    (matches || []).filter(isSettled).forEach(m => { (settledByRound[Number(m.round)] = settledByRound[Number(m.round)] || []).push(m); });
    const predOf = {};
    (predictions || []).forEach(p => { predOf[`${p.nickname}|${p.matchId}`] = p; });
    const roundStats = (nick, round) => {
        let pts = 0, exact = 0, error = 0;
        (settledByRound[Number(round)] || []).forEach(m => {
            const p = predOf[`${nick}|${m._id}`];
            if (!p) { error += CUP_MISSING_ERROR; return; }
            pts += p.pointsEarned || 0;
            if (outcomeFor(p, m) === 'exact') exact++;
            error += Math.abs(p.homePred - m.homeScore) + Math.abs(p.awayPred - m.awayScore);
        });
        return { pts, exact, error };
    };
    return (cupMatches || []).map(c => {
        const raw = c.toObject ? c.toObject() : { ...c };
        const rm = raw.roundNumber ? matches.filter(m => Number(m.round) === Number(raw.roundNumber)) : [];
        const started = rm.some(isSettled);
        const roundDone = rm.length > 0 && rm.every(m => m.voidPredictions || (m.homeScore !== null && m.homeScore !== undefined));
        const none = { pts: 0, exact: 0, error: 0 };
        const a = raw.roundNumber ? roundStats(raw.player1, raw.roundNumber) : none;
        const b = raw.roundNumber ? roundStats(raw.player2, raw.roundNumber) : none;
        const auto = raw.autoScore !== false && !!raw.roundNumber;
        const score1 = auto ? (started ? a.pts : null) : (raw.score1 ?? null);
        const score2 = auto ? (started ? b.pts : null) : (raw.score2 ?? null);
        const finished = auto ? roundDone : (score1 !== null && score2 !== null);
        let winner = null, decidedBy = null;
        if (finished && score1 !== null && score2 !== null) {
            if (score1 !== score2) { winner = score1 > score2 ? raw.player1 : raw.player2; decidedBy = 'points'; }
            else if (a.exact !== b.exact) { winner = a.exact > b.exact ? raw.player1 : raw.player2; decidedBy = 'exact'; }
            else if (auto && a.error !== b.error) { winner = a.error < b.error ? raw.player1 : raw.player2; decidedBy = 'error'; }
            else { winner = raw.player1; decidedBy = 'seed'; }
        }
        return {
            ...raw, score1, score2, exact1: a.exact, exact2: b.exact,
            error1: started ? a.error : null, error2: started ? b.error : null,
            finished, live: started && !finished, winner, decidedBy
        };
    });
}

/**
 * Ukrywanie typów przed blokadą - realizowane NA SERWERZE.
 * Wcześniej kłódka była tylko w HTML, a /api/public/data oddawało wszystkie typy.
 */
function maskPredictions(predictions, matches, lockMinutes, now = Date.now()) {
    const byId = indexMatches(matches);
    return predictions.map(p => {
        const raw = p.toObject ? p.toObject() : { ...p };
        const m = byId[raw.matchId];
        const reveal = m && isLocked(m, lockMinutes, now);
        if (reveal) return { ...raw, hidden: false };
        // Przed blokadą świat widzi tylko: kto już wytypował.
        return {
            _id: raw._id,
            season: raw.season,
            nickname: raw.nickname,
            matchId: raw.matchId,
            usedJoker: false,
            homePred: null,
            awayPred: null,
            pointsEarned: null,
            hidden: true
        };
    });
}

module.exports = {
    HOUR, MINUTE, scoringOf, mapToObject, objectToMap, stageNamesOf, playoffRoundsOf, lockMinutesOf, lockTime, longTermLockAt, isLocked, isSettled,
    outcomeOf, calculatePoints, settle, buildStandings, buildPlayerStats, buildRoundWinners, buildRoundProgress,
    buildH2H, buildAllTime, buildCupResults, CUP_MISSING_ERROR, buildFinale, compareRank, uniqueTeams, indexMatches, maskPredictions,
    keepJoker, groupTips, groupTipsByMatch
};
