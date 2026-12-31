/* ------------------------------------------------------------------
   Faza finałowa z tabeli: propozycja par i terminów, którą admin poprawia i zapisuje.
   Układ Ekstraligi (od 2025): 1-4 półfinały, 5-8 play-down o utrzymanie, potem finał,
   mecz o 3. miejsce i mecz o 7. miejsce. Wszystko w dwumeczach; rewanż u wyżej sklasyfikowanego.
   Lider grupy może sam wybrać rywala, dlatego pary zawsze są do edycji przed zapisem.
------------------------------------------------------------------- */
const S = require('./scoring');
const F = require('./format');
const { readPreset } = require('./importer');
const { dayOf, hasResult } = require('./fixtures');

const LABELS = { semi: 'Półfinał', down: 'Play-down', final: 'Finał', bronze: 'Mecz o 3. miejsce', seventh: 'Mecz o 7. miejsce' };
const STAGES = { first: ['semi', 'down'], second: ['seventh', 'bronze', 'final'] };

const addDays = (day, n) => new Date(new Date(`${day}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

/** Suma dwumeczu. seedOf(team) - miejsce w tabeli; przy remisie awansuje wyżej sklasyfikowany (do potwierdzenia przez admina). */
function tieResult(a, b, matches, rounds, seedOf) {
    const legs = matches.filter(m => rounds.includes(Number(m.round)) && [m.homeTeam, m.awayTeam].includes(a) && [m.homeTeam, m.awayTeam].includes(b));
    const sum = t => legs.reduce((acc, m) => acc + (hasResult(m) ? (m.homeTeam === t ? m.homeScore : m.awayScore) : 0), 0);
    const [sa, sb] = [sum(a), sum(b)];
    const done = legs.length >= 2 && legs.every(hasResult);
    const better = seedOf(a) <= seedOf(b) ? a : b;
    const winner = sa > sb ? a : sb > sa ? b : better;
    return { a, b, scoreA: sa, scoreB: sb, done, drawn: done && sa === sb, winner, loser: winner === a ? b : a };
}

/**
 * Plan rundy fazy finałowej. stage: "first" (półfinały + play-down) albo "second" (finały).
 * Zwraca { rounds: [r, r+1], ties: [{ kind, label, home, away, dates }], warnings, ready }.
 * home/away dotyczą PIERWSZEGO meczu (gospodarzem jest niżej sklasyfikowany).
 */
function planStage(season, matches, stage) {
    const fmt = F.formatOf(season);
    const table = S.buildStandings(matches, season.teams, S.playoffRoundsOf(season), season.standingsAdjustments);
    const seedOf = t => { const i = table.findIndex(x => x.name === t); return i < 0 ? 99 : i + 1; };
    const first = [fmt.firstFinal, fmt.firstFinal + 1], second = [fmt.firstFinal + 2, fmt.firstFinal + 3];
    const warnings = [];
    const pair = (kind, x, y) => (seedOf(x) > seedOf(y) ? { kind, home: x, away: y } : { kind, home: y, away: x });
    let ties = [], ready = true;

    if (stage === 'second') {
        const legs = matches.filter(m => first.includes(Number(m.round)));
        const seen = new Set();
        const results = [];
        legs.forEach(m => {
            const key = [m.homeTeam, m.awayTeam].sort().join('|');
            if (seen.has(key)) return;
            seen.add(key);
            results.push(tieResult(m.homeTeam, m.awayTeam, matches, first, seedOf));
        });
        const top = results.filter(r => seedOf(r.a) <= 4 && seedOf(r.b) <= 4);
        const low = results.filter(r => seedOf(r.a) > 4 && seedOf(r.b) > 4);
        if (!results.length) { warnings.push('Najpierw dodaj półfinały i play-down.'); ready = false; }
        results.filter(r => !r.done).forEach(r => { warnings.push(`Dwumecz ${r.a} – ${r.b} nie jest jeszcze rozstrzygnięty.`); ready = false; });
        results.filter(r => r.drawn).forEach(r => warnings.push(`Remis w dwumeczu ${r.a} – ${r.b}: przyjęto awans wyżej sklasyfikowanej drużyny (${r.winner}) — sprawdź komunikat ligi.`));
        if (low.length === 2) ties.push(pair('seventh', low[0].loser, low[1].loser));
        if (top.length === 2) ties.push(pair('bronze', top[0].loser, top[1].loser), pair('final', top[0].winner, top[1].winner));
        if (results.length && top.length !== 2) { warnings.push('Nie widzę dwóch półfinałów drużyn z miejsc 1–4 — wybierz pary ręcznie.'); ready = false; }
    } else {
        const names = table.map(t => t.name);
        const regular = matches.filter(m => Number(m.round) < fmt.firstFinal);
        const left = regular.filter(m => !hasResult(m) && !m.voidPredictions).length;
        if (left || !regular.length) { warnings.push(regular.length ? `Runda zasadnicza jeszcze trwa (bez wyniku: ${left}) — tabela może się zmienić.` : 'Brak rozegranej rundy zasadniczej.'); ready = false; }
        if (names.length >= 4) ties.push(pair('semi', names[0], names[3]), pair('semi', names[1], names[2]));
        const rest = names.slice(4);
        for (let i = 0; i < Math.floor(rest.length / 2); i++) ties.push(pair('down', rest[i], rest[rest.length - 1 - i]));
    }

    // terminy: z gotowego terminarza na ten rok, a bez niego - kolejne weekendy po ostatnim meczu
    const preset = readPreset(season.year);
    const finals = (preset && preset.finals) || {};
    const last = matches.filter(m => Number(m.round) < (stage === 'second' ? second[0] : first[0])).map(m => new Date(m.matchDate).getTime()).filter(Boolean);
    const lastDay = dayOf(last.length ? Math.max(...last) : Date.now());
    const sunday = addDays(lastDay, 14 - new Date(`${lastDay}T12:00:00Z`).getUTCDay());
    // w pliku: jedna para terminów dla całego etapu albo osobna dla każdego dwumeczu
    const planned = (t, i) => {
        const d = finals[t.kind];
        return d && Array.isArray(d[0]) ? d[ties.slice(0, i).filter(x => x.kind === t.kind).length] : d;
    };
    ties = ties.map((t, i) => ({
        ...t, label: LABELS[t.kind],
        dates: planned(t, i) || [0, 1].map(leg => addDays(sunday, leg * 7 - (['down', 'seventh'].includes(t.kind) ? 2 : 0)))
    }));
    return {
        stage: stage === 'second' ? 'second' : 'first', rounds: stage === 'second' ? second : first, ties, warnings, ready,
        datesNote: finals.note && ties.some(t => finals[t.kind]) ? finals.note : null,
        table: table.map((t, i) => ({ position: i + 1, name: t.name, points: t.points }))
    };
}

module.exports = { planStage, tieResult, LABELS, STAGES };
