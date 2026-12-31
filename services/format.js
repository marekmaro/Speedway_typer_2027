/* ------------------------------------------------------------------
   Format sezonu liczony z LICZBY DRUŻYN, a nie z roku:
   8 drużyn -> 14 kolejek rundy zasadniczej + 4 rundy fazy finałowej (15-18),
   10 drużyn -> 18 + 4 (19-22) itd. Dzięki temu zmiana wielkości ligi nie wymaga zmian w kodzie.
   Nazwy rund admin może zmienić w panelu (Sezon -> Zasady -> Nazwy rund).
------------------------------------------------------------------- */
const { MIN_VALID_TOTAL, MIN_VALID_TOTAL_FINALS } = require('../config');
const S = require('./scoring');

const DEFAULT_TEAMS = 8;

/** Ile kolejek ma runda zasadnicza (każdy z każdym, mecz i rewanż). */
function regularRoundsFor(teamCount) {
    const n = Number(teamCount) >= 4 ? Number(teamCount) : DEFAULT_TEAMS;
    return 2 * (n % 2 ? n : n - 1);
}

/**
 * Faza finałowa Ekstraligi (od sezonu 2025): miejsca 1-4 jadą półfinały, miejsca 5-8 play-down o utrzymanie,
 * potem finał, mecz o 3. miejsce i mecz o 7. miejsce. Wszystko w dwumeczach = 4 rundy.
 */
function defaultStageNames(teamCount) {
    const r = regularRoundsFor(teamCount);
    const down = !(Number(teamCount) >= 4) || Number(teamCount) >= 6;
    return down ? {
        [r + 1]: 'Półfinały i play-down',
        [r + 2]: 'Półfinały i play-down (rewanże)',
        [r + 3]: 'Finał, mecze o 3. i 7. miejsce',
        [r + 4]: 'Finał, mecze o 3. i 7. miejsce (rewanże)'
    } : {
        [r + 1]: 'Półfinały',
        [r + 2]: 'Półfinały (rewanże)',
        [r + 3]: 'Finał i mecz o 3. miejsce',
        [r + 4]: 'Finał i mecz o 3. miejsce (rewanże)'
    };
}

/** Nazwy wpisywane automatycznie przez wersję 3 (dawny układ z 6 rundami finałowymi). */
const LEGACY_STAGE_NAMES = {
    15: 'Mecze o 5-6 miejsce',
    16: 'Mecze o 5-6 miejsce (rewanże)',
    17: 'Półfinały',
    18: 'Półfinały (rewanże)',
    19: 'Finał / mecz o 3. miejsce',
    20: 'Finał / o 3. miejsce (rewanże)'
};

const sameNames = (a, b) => {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => a[k] === b[k]);
};

/** Czy nazwy są domyślne (nikt ich nie edytował)? Tylko takie wolno podmienić przy zmianie liczby drużyn. */
function isAutoStageNames(names) {
    if (!Object.keys(names).length || sameNames(names, LEGACY_STAGE_NAMES)) return true;
    for (let n = 4; n <= 20; n++) if (sameNames(names, defaultStageNames(n))) return true;
    return false;
}

/**
 * Dopasowuje domyślne nazwy rund do liczby drużyn. Nie rusza nazw edytowanych przez admina ani sezonu,
 * w którym są już mecze fazy finałowej (zmiana przesunęłaby granicę tabeli). Zwraca true, gdy coś zmieniono.
 */
function refreshStageNames(season, matches = []) {
    const current = S.stageNamesOf(season);
    if (!isAutoStageNames(current)) return false;
    let next = defaultStageNames((season.teams || []).length);
    if (sameNames(current, next)) return false;
    const played = matches.map(m => Number(m.round));
    if (played.some(r => r >= Math.min(...Object.keys(current).map(Number)))) return false;
    // stare dane bez nazw, rozegrane jeszcze w układzie z 6 rundami finałowymi (15-20)
    const lastNamed = Math.max(...Object.keys(next).map(Number));
    if (!Object.keys(current).length && played.some(r => r > lastNamed && LEGACY_STAGE_NAMES[r])) next = LEGACY_STAGE_NAMES;
    season.stageNames = next;
    return true;
}

/** Granice sezonu: ile kolejek rundy zasadniczej i od której rundy zaczyna się faza finałowa. */
function formatOf(season) {
    const teams = (season && season.teams && season.teams.length) || 0;
    const finals = S.playoffRoundsOf(season).sort((a, b) => a - b);
    const byTeams = regularRoundsFor(teams);
    return {
        teams,
        regularRounds: finals.length ? Math.min(finals[0] - 1, byTeams) : byTeams,
        expectedRegular: byTeams,
        finalRounds: finals,
        firstFinal: finals.length ? finals[0] : byTeams + 1
    };
}

/** Najmniejsza suma punktów, przy której przerwany mecz jest zaliczony (8 biegów, w fazie finałowej 12). */
function minTotalFor(season, round) {
    return S.playoffRoundsOf(season).includes(Number(round)) ? MIN_VALID_TOTAL_FINALS : MIN_VALID_TOTAL;
}

/**
 * Kontrola terminarza rundy zasadniczej: każda para gra raz u siebie i raz na wyjeździe,
 * a w kolejce każda drużyna dokładnie raz.
 */
function auditFixtures(matches, teams, regularRounds) {
    const regular = matches.filter(m => Number(m.round) >= 1 && Number(m.round) <= regularRounds);
    const count = {};
    regular.forEach(m => { const k = `${m.homeTeam}|${m.awayTeam}`; count[k] = (count[k] || 0) + 1; });
    const missing = [], doubled = [];
    teams.forEach(h => teams.forEach(a => {
        if (h === a) return;
        const n = count[`${h}|${a}`] || 0;
        if (!n) missing.push([h, a]);
        if (n > 1) doubled.push([h, a]);
    }));
    const clashes = [];
    const rounds = [...new Set(regular.map(m => Number(m.round)))].sort((x, y) => x - y);
    rounds.forEach(r => {
        const seen = {};
        regular.filter(m => Number(m.round) === r).forEach(m => [m.homeTeam, m.awayTeam].forEach(t => { seen[t] = (seen[t] || 0) + 1; }));
        Object.entries(seen).filter(([, n]) => n > 1).forEach(([team]) => clashes.push({ round: r, team }));
    });
    return { regular: regular.length, expected: teams.length * (teams.length - 1), rounds, missing, doubled, clashes };
}

module.exports = {
    DEFAULT_TEAMS, LEGACY_STAGE_NAMES, regularRoundsFor, defaultStageNames, isAutoStageNames,
    refreshStageNames, formatOf, minTotalFor, auditFixtures
};
