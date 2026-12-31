const { Season, Match, Prediction, LongTerm, CupMatch, Player } = require('../models/Database');
const { LEGACY_SEASON, DEFAULT_LOCK_MINUTES, LEAGUE_NAME, LEAGUE_URL } = require('../config');
const { settle, scoringOf, uniqueTeams, mapToObject, objectToMap, indexMatches } = require('./scoring');
const { defaultStageNames, refreshStageNames } = require('./format');

/** Bieżący rok w Polsce - od niego zależy domyślny sezon świeżej instalacji i propozycja nowego sezonu. */
const currentYear = (now = Date.now()) => Number(new Date(now).toLocaleString('en-US', { timeZone: 'Europe/Warsaw', year: 'numeric' }));

/** Źródło wyników, gdy nikt nie wskazał innego (ani w poprzednim sezonie, ani w SCRAPER_URLS): strona ligi. */
const defaultSources = () => (String(process.env.SCRAPER_URLS || '').trim() ? [] : [LEAGUE_URL]);

/** Aktywny sezon; jeśli baza jest pusta, tworzy go automatycznie. */
async function getActiveSeason() {
    let season = await Season.findOne({ isActive: true });
    if (!season) {
        season = await Season.findOne().sort({ year: -1 });
        if (season) { season.isActive = true; await season.save(); }
    }
    if (!season) {
        // Dane z wersji 1 (mecze bez sezonu) -> sezon LEGACY z dawną blokadą 24 h.
        // Świeża instalacja -> bieżący rok i blokada v3 (1 min przed startem).
        const legacy = (await Match.countDocuments({})) > 0;
        const year = legacy ? LEGACY_SEASON : currentYear();
        season = await Season.create({
            year,
            label: `${LEAGUE_NAME} ${year}`,
            isActive: true,
            // stary typer miał rundy finałowe 15-20; nazwy dobierze bootstrap po tym, co jest w bazie
            stageNames: legacy ? {} : defaultStageNames(),
            ...(legacy ? {} : { lockMinutes: DEFAULT_LOCK_MINUTES, scraperUrls: defaultSources() })
        });
    }
    return season;
}

/** Sezon z zapytania (?season=2026) albo aktywny. */
async function resolveSeason(req) {
    const year = Number(req.query.season || req.body?.season);
    if (year) {
        const s = await Season.findOne({ year });
        if (s) return s;
    }
    return getActiveSeason();
}

/**
 * Zakłada nowy sezon. Czego admin nie podał, dziedziczy po ostatnim wcześniejszym sezonie: punktację,
 * źródła wyników (rok w adresie zamienia się na {rok}) i inne nazwy drużyn, które nadal są w lidze.
 */
async function createSeason(year, { label, teams, lockMinutes, scoring, stageNames } = {}) {
    const previous = (await Season.find().sort({ year: -1 })).find(s => s.year < year) || null;
    const list = teams && teams.length ? teams : [];
    const aliases = {};
    if (previous) Object.entries(mapToObject(previous.teamAliases)).forEach(([team, v]) => { if (list.includes(team)) aliases[team] = [...v]; });
    return Season.create({
        year,
        label: label || `${LEAGUE_NAME} ${year}`,
        teams: list,
        lockMinutes: lockMinutes === undefined ? DEFAULT_LOCK_MINUTES : lockMinutes,
        scoring: { ...scoringOf(previous), ...(scoring || {}) },
        stageNames: stageNames && Object.keys(stageNames).length ? stageNames : defaultStageNames(list.length),
        ...(previous ? { leagueSync: previous.leagueSync !== false, autoApprove: !!previous.autoApprove } : {}),
        scraperUrls: previous && (previous.scraperUrls || []).length
            ? previous.scraperUrls.map(u => u.split(String(previous.year)).join('{rok}')) : defaultSources(),
        teamAliases: objectToMap(aliases)
    });
}

/**
 * Jednorazowa migracja z wersji 1: stare dokumenty nie mają pola "season".
 * Odpala się sama przy starcie serwera, więc nie musisz nic klikać.
 */
async function bootstrap() {
    const orphanMatches = await Match.countDocuments({ season: { $in: [null, undefined] } });
    const orphanPreds = await Prediction.countDocuments({ season: { $in: [null, undefined] } });
    const orphanLt = await LongTerm.countDocuments({ season: { $in: [null, undefined] } });
    const orphanCup = await CupMatch.countDocuments({ season: { $in: [null, undefined] } });
    const total = orphanMatches + orphanPreds + orphanLt + orphanCup;

    if (total > 0) {
        await Match.updateMany({ season: { $in: [null, undefined] } }, { $set: { season: LEGACY_SEASON } });
        await Prediction.updateMany({ season: { $in: [null, undefined] } }, { $set: { season: LEGACY_SEASON } });
        await LongTerm.updateMany({ season: { $in: [null, undefined] } }, { $set: { season: LEGACY_SEASON } });
        // wyniki pucharu wpisywane ręcznie zostają takie, jakie były - bez przeliczania z typów
        await CupMatch.updateMany({ season: { $in: [null, undefined] }, score1: { $ne: null } }, { $set: { autoScore: false } });
        await CupMatch.updateMany({ season: { $in: [null, undefined] }, autoScore: { $exists: false } }, { $set: { autoScore: true } });
        await CupMatch.updateMany({ season: { $in: [null, undefined] } }, { $set: { season: LEGACY_SEASON } });
        console.log(`🔁 Migracja v1 -> v2: ${total} dokumentów przypisano do sezonu ${LEGACY_SEASON}.`);
    }

    const season = await getActiveSeason();
    if (!season.teams || season.teams.length === 0) {
        const matches = await Match.find({ season: season.year }).select('homeTeam awayTeam');
        if (matches.length) {
            season.teams = uniqueTeams(matches);
            await season.save();
            console.log(`🏁 Sezon ${season.year}: wykryto ${season.teams.length} drużyn z terminarza.`);
        }
    }
    // Domyślne nazwy rund (także te z wersji 3) dopasowujemy do obecnego formatu; nazwy edytowane zostają
    if (refreshStageNames(season, await Match.find({ season: season.year }).select('round').lean())) {
        await season.save();
        console.log(`🏁 Sezon ${season.year}: nazwy rund fazy finałowej dopasowane do liczby drużyn.`);
    }

    // Gracze z wersji 1 nie mają tych pól wcale, a po nich szukamy m.in. komu przypomnieć o typach.
    // Pusta lista sezonów to co innego: admin wypisał gracza i start serwera nie może go dopisać z powrotem.
    await Player.updateMany({ isActive: { $exists: false } }, { $set: { isActive: true } });
    await Player.updateMany({ seasons: { $exists: false } }, { $set: { seasons: [season.year] } });
    await restoreArchiveMembers();

    // Ostrzeżenie o zdublowanych meczach (zdarzało się w wersji 1 przy wgrywaniu play-off)
    try {
        const dups = await Match.aggregate([
            { $group: { _id: { s: '$season', r: '$round', h: '$homeTeam', a: '$awayTeam' }, n: { $sum: 1 } } },
            { $match: { n: { $gt: 1 } } }
        ]);
        if (dups.length) {
            console.warn(`⚠️  W bazie jest ${dups.length} zdublowanych meczów — usuń nadmiarowe w panelu (zakładka Terminarz), inaczej indeks unikalny się nie zbuduje.`);
            dups.slice(0, 10).forEach(d => console.warn(`   • S${d._id.s} R${d._id.r}: ${d._id.h} vs ${d._id.a} (x${d.n})`));
        }
    } catch (e) { /* aggregate nie jest krytyczne */ }

    return season;
}

/** Zakończony sezon bez składu (po starych wersjach): grali w nim ci, którzy mają w nim typy. */
async function restoreArchiveMembers() {
    for (const s of await Season.find({ isFinished: true })) {
        if (await Player.countDocuments({ seasons: s.year })) continue;
        const tips = [...await Prediction.find({ season: s.year }).select('nickname').lean(), ...await LongTerm.find({ season: s.year }).select('nickname').lean()];
        const players = await Player.find({ nickname: { $in: [...new Set(tips.map(t => t.nickname))] } });
        for (const p of players) { p.seasons = [...p.seasons, s.year].sort((a, b) => a - b); await p.save(); }
        if (players.length) console.log(`👥 Sezon ${s.year}: odtworzono skład (${players.length}) na podstawie typów.`);
    }
}

/**
 * Zapisuje punkty tylko tam, gdzie się zmieniły - jednym bulkWrite zamiast N zapisów.
 * Przy 30 graczach i 4 meczach kolejki to 1 zapytanie zamiast 120.
 */
async function applySettlement(preds, byId, scoring) {
    const ops = [];
    for (const p of preds) {
        const next = settle(p, byId[p.matchId], scoring);
        if (p.pointsEarned !== next.pointsEarned || (p.outcome || null) !== next.outcome) {
            ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: next } } });
        }
    }
    if (ops.length) await Prediction.bulkWrite(ops, { ordered: false });
    return ops.length;
}

/** Przeliczenie punktów dla jednego meczu. */
async function recalcMatch(match, season) {
    const scoring = scoringOf(season);
    const preds = await Prediction.find({ season: match.season, matchId: String(match._id) })
        .select('_id matchId homePred awayPred usedJoker pointsEarned outcome').lean();
    await applySettlement(preds, { [String(match._id)]: match }, scoring);
    return preds.length;
}

/** Przeliczenie całego sezonu od zera. */
async function recalcSeason(year) {
    const season = await Season.findOne({ year });
    const scoring = scoringOf(season);
    const matches = await Match.find({ season: year }).lean();
    const preds = await Prediction.find({ season: year })
        .select('_id matchId homePred awayPred usedJoker pointsEarned outcome').lean();
    const changed = await applySettlement(preds, indexMatches(matches), scoring);
    return { predictions: preds.length, changed };
}

/** Rozliczenie typów długoterminowych po zakończeniu sezonu. */
async function resolveLongTerm(year, results) {
    const season = await Season.findOne({ year });
    const scoring = scoringOf(season);
    const bets = await LongTerm.find({ season: year });
    let awarded = 0;
    for (const bet of bets) {
        let earned = 0;
        if (results.champion && bet.champion === results.champion) earned += scoring.longTermEach;
        if (results.bronze && bet.bronze === results.bronze) earned += scoring.longTermEach;
        if (results.relegation && bet.relegation === results.relegation) earned += scoring.longTermEach;
        bet.pointsEarned = earned;
        await bet.save();
        awarded += earned;
    }
    if (season) {
        season.results = {
            champion: results.champion || '',
            bronze: results.bronze || '',
            relegation: results.relegation || ''
        };
        await season.save();
    }
    return { players: bets.length, awarded };
}

module.exports = { currentYear, createSeason, getActiveSeason, resolveSeason, bootstrap, recalcMatch, recalcSeason, resolveLongTerm };
