/* ------------------------------------------------------------------
   Jedno miejsce, w którym wynik trafia do meczu - bez względu na to,
   czy wpisał go admin ręcznie, czy zatwierdził draft ze scrapera.
------------------------------------------------------------------- */
const { Season, Match, Prediction, ResultDraft } = require('../models/Database');
const { recalcMatch } = require('./seasons');
const push = require('./push');
const S = require('./scoring');
const { shortName } = require('./names');
const { MAX_SCORE } = require('../config');

/**
 * Zapisuje wynik, przelicza typy meczu i (opcjonalnie) wysyła graczom push z ich punktami.
 * opts: { source: 'admin'|'scraper', walkover, notify }
 */
async function applyResult(match, homeScore, awayScore, opts = {}) {
    match.homeScore = homeScore;
    match.awayScore = awayScore;
    match.isPostponed = false;
    match.resultSource = opts.source || 'admin';
    match.resultConfirmedAt = new Date();
    if (opts.walkover !== undefined) {
        // Walkower: tabela ligi liczy wynik, ale typów nie rozliczamy (joker wraca do gracza)
        if (opts.walkover) match.voidPredictions = true;
        else if (match.isWalkover) match.voidPredictions = false; // cofnięcie walkowera
        match.isWalkover = !!opts.walkover;
    }
    await match.save();
    const season = await Season.findOne({ year: match.season });
    const n = await recalcMatch(match, season);
    if (opts.notify) notifyResult(match).catch(e => console.warn('⚠️  push wyniku:', e.message));
    return n;
}

/** Push do każdego gracza, który typował mecz: "Motor – Sparta 52:38 · +5 pkt". */
async function notifyResult(match) {
    if (!push.isConfigured()) return 0;
    if (!(await push.onceOnly(`result:${match._id}:${match.homeScore}:${match.awayScore}`))) return 0;
    const preds = await Prediction.find({ matchId: String(match._id) }).lean();
    const title = `🏁 ${S.isSettled(match) ? 'Wynik' : 'Mecz'}: ${shortName(match.homeTeam)} – ${shortName(match.awayTeam)}`;
    let sent = 0;
    for (const p of preds) {
        const body = match.voidPredictions
            ? `${match.homeScore}:${match.awayScore} — typy anulowane (walkower).`
            : `${match.homeScore}:${match.awayScore} · Twój typ ${p.homePred}:${p.awayPred} · +${p.pointsEarned || 0} pkt`;
        sent += await push.notifyPlayer(p.nickname, { title, body, url: '/', tag: `result-${match._id}` });
    }
    return sent;
}

async function clearResult(match) {
    // Bez wyniku nie ma walkowera - przy okazji przywracamy rozliczanie typów
    if (match.isWalkover) { match.isWalkover = false; match.voidPredictions = false; }
    match.homeScore = null;
    match.awayScore = null;
    match.resultSource = null;
    match.resultConfirmedAt = null;
    await match.save();
    await Prediction.updateMany({ matchId: String(match._id) }, { $set: { pointsEarned: null, outcome: null } });
}

const clampScore = v => {
    const n = Number(v);
    return v !== null && v !== '' && Number.isInteger(n) && n >= 0 && n <= MAX_SCORE ? n : null;
};
const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };

/** Zatwierdza wynik ze scrapera (admin albo automat). override: { homeScore, awayScore, force, notify, auto } */
async function approveDraft(draft, override = {}) {
    const match = await Match.findById(draft.matchId);
    if (!match) fail('Mecz z draftu już nie istnieje.', 404);
    const h = clampScore(override.homeScore ?? draft.homeScore);
    const a = clampScore(override.awayScore ?? draft.awayScore);
    if (h === null || a === null) fail(`Wynik musi być liczbą 0-${MAX_SCORE}.`, 400);
    const corrected = h !== draft.homeScore || a !== draft.awayScore;
    if ((draft.blockers || []).length && !corrected && !override.force) {
        fail('Ten wynik nie przeszedł kontroli (patrz uwagi). Popraw liczby albo zatwierdź świadomie.', 409);
    }
    const n = await applyResult(match, h, a, { source: corrected ? 'admin' : 'scraper', notify: override.notify !== false });
    await ResultDraft.updateOne({ _id: draft._id }, { $set: {
        status: 'approved', decidedAt: new Date(), homeScore: h, awayScore: a, autoApproved: !!override.auto,
        ...(corrected ? { scrapedHome: draft.homeScore, scrapedAway: draft.awayScore } : {})
    } });
    // inne drafty tego meczu tracą sens
    await ResultDraft.updateMany({ matchId: draft.matchId, status: 'draft', _id: { $ne: draft._id } }, { $set: { status: 'rejected', decidedAt: new Date() } });
    return { match, h, a, n };
}

/** Cofa wynik zatwierdzony automatycznie: punkty znikają, a odczyt wraca do ręcznego zatwierdzenia. */
async function undoAuto(draft) {
    const match = await Match.findById(draft.matchId);
    if (!match) fail('Mecz już nie istnieje.', 404);
    if (match.homeScore !== draft.homeScore || match.awayScore !== draft.awayScore) fail('Wynik tego meczu został już zmieniony — popraw go w zakładce Mecze.', 409);
    await clearResult(match);
    await ResultDraft.updateOne({ _id: draft._id }, { $set: { status: 'draft', decidedAt: null, autoApproved: false, autoHold: true } });
    return match;
}

module.exports = { applyResult, clearResult, notifyResult, approveDraft, undoAuto, clampScore };
