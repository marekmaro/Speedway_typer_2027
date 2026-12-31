/* Wspólne dla tras admina: obsługa błędów, sezon z żądania i dziennik zmian. */
const { Season, AdminLog } = require('../models/Database');
const { getActiveSeason } = require('../services/seasons');

const wrap = fn => (req, res) => fn(req, res).catch(err => {
    console.error('❌ admin:', err);
    res.status(500).json({ error: err.message || 'Błąd serwera.' });
});

async function seasonOf(req) {
    const year = Number(req.body?.season || req.query?.season);
    if (year) {
        const s = await Season.findOne({ year });
        if (s) return s;
    }
    return getActiveSeason();
}

// Zapisy, które niczego nie zmieniają w grze (testy, podglądy, włączenie powiadomień na telefonie)
const SILENT = new Set(['logout', 'push/test', 'push/subscribe', 'jobs/scrape', 'jobs/reminders', 'jobs/league']);

/**
 * Każda udana zmiana admina trafia do dziennika (panel -> System). Treść = komunikat z odpowiedzi
 * albo res.locals.log, gdy trasa chce zapisać więcej (np. "było 50:40"). Linków graczy tu nie ma.
 */
function logWrites(req, res, next) {
    const action = req.path.replace(/^\//, '');
    if (req.method !== 'POST' || SILENT.has(action) || (req.body && req.body.dryRun)) return next();
    const json = res.json.bind(res);
    res.json = body => {
        if (res.statusCode < 400) {
            const summary = String(res.locals.log || (body && body.message) || action).slice(0, 500);
            AdminLog.create({ action, season: Number(req.body?.season || req.body?.year) || null, summary })
                .catch(e => console.warn('⚠️  dziennik zmian:', e.message));
        }
        return json(body);
    };
    next();
}

module.exports = { wrap, seasonOf, logWrites };
