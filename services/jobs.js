/* ------------------------------------------------------------------
   Zadania w tle: scraper wyników, godziny ze strony ligi i przypomnienia o typach.

   Na Render (plan darmowy) serwer zasypia po 15 min bez ruchu, więc setInterval
   nie wystarczy. Dlatego każde zadanie można też odpalić z zewnątrz:
   POST /api/cron/run  (nagłówek x-cron-secret) - np. z GitHub Actions co 30 min
   (gotowy workflow w .github/workflows/cron.yml). Wywołanie przy okazji budzi serwer.
------------------------------------------------------------------- */
const { Season, Match, Prediction, Player, PushSubscription, JobRun, ResultDraft, AdminLog } = require('../models/Database');
const { runScrape } = require('./scraper');
const League = require('./league');
const { approveDraft } = require('./results');
const cache = require('./cache');
const push = require('./push');
const S = require('./scoring');
const { REMINDER_MINUTES } = require('../config');
const { shortName: short } = require('./names');

const running = new Set();

/** Zabezpieczenie przed równoległym uruchomieniem tego samego zadania + zapis do dziennika. */
async function guarded(name, fn) {
    if (running.has(name)) return { ok: false, summary: 'Zadanie już trwa.' };
    running.add(name);
    try {
        const out = await fn();
        await JobRun.create({ job: name, ok: out.ok !== false, summary: out.summary, details: out }).catch(() => {});
        return out;
    } catch (e) {
        console.error(`❌ job ${name}:`, e);
        await JobRun.create({ job: name, ok: false, summary: e.message }).catch(() => {});
        return { ok: false, summary: e.message };
    } finally {
        running.delete(name);
    }
}

/** Zatwierdza pewne wyniki (dwa zgodne pobrania bez uwag). Gracze dostają punkty i push jak przy ręcznym zatwierdzeniu. */
async function approveReady(ids) {
    const done = [];
    for (const id of ids) {
        const draft = await ResultDraft.findById(id);
        if (!draft || draft.status !== 'draft') continue;
        try {
            const { match, h, a } = await approveDraft(draft, { auto: true });
            done.push(`${short(match.homeTeam)} – ${short(match.awayTeam)} ${h}:${a}`);
        } catch (e) { console.warn('⚠️  automatyczne zatwierdzenie:', e.message); }
    }
    return done;
}

/** Scraper + powiadomienie admina, gdy pojawiły się wyniki do zatwierdzenia. */
function scrapeJob(opts = {}) {
    return guarded('scrape', async () => {
        const out = await runScrape(opts);
        const season = opts.season || await Season.findOne({ isActive: true });
        const auto = !!(season && season.autoApprove && !season.isFinished);
        if (auto && out.ready && out.ready.length) {
            out.approved = await approveReady(out.ready);
            if (out.approved.length) {
                cache.invalidate();
                out.summary += `. Zatwierdzone automatycznie: ${out.approved.join(', ')}`;
                await AdminLog.create({ action: 'auto-approve', season: season.year, summary: `Automatycznie zatwierdzone: ${out.approved.join(', ')}`.slice(0, 500) }).catch(() => {});
            }
        }
        // przy automacie pewne wyniki zatwierdzą się same, więc admina wołamy tylko do tych z uwagami
        const news = auto ? out.attention || [] : out.createdList || [];
        if ((out.created || out.updated) && news.length) {
            const pending = await ResultDraft.countDocuments({ status: 'draft' });
            await push.notifyAdmins({
                title: '📥 Wyniki czekają na zatwierdzenie',
                body: `${news.slice(0, 3).join(' · ')}${pending > 3 ? ` (+${pending - 3})` : ''}`,
                url: '/admin#pulpit',
                tag: 'drafts',
                urgency: 'high'
            });
        } else if (out.sourceErrors && out.sourceErrors.length && out.ok === false) {
            // Wszystkie źródła padły - pewnie zmienił się układ strony. Raz dziennie wystarczy.
            const day = new Date().toISOString().slice(0, 10);
            if (await push.onceOnly(`scrape-broken:${day}`)) {
                await push.notifyAdmins({ title: '⚠️ Scraper nie działa', body: out.sourceErrors[0], url: '/admin#sezon/auto', tag: 'scraper' });
            }
        }
        return out;
    });
}

/**
 * Godziny i terminy ze strony ligi, raz na dobę (blisko meczu częściej). Bez powiadomień - zmiany są w dzienniku.
 * opts: { season, force, now, fetchHtml }. Zwraca null, gdy jeszcze nie pora.
 */
async function leagueJob(opts = {}) {
    const season = opts.season || await Season.findOne({ isActive: true });
    if (!season || season.isFinished || (!opts.force && !League.syncEnabled(season))) return null;
    const now = opts.now || Date.now();
    if (!opts.force) {
        const last = await JobRun.findOne({ job: 'league' }).sort({ createdAt: -1 }).lean();
        if (!League.syncDue(last, await Match.find({ season: season.year }).lean(), now)) return null;
    }
    // przy okazji sprzątamy dziennik zadań: starsze wpisy do niczego nie służą
    await JobRun.deleteMany({ createdAt: { $lt: new Date(now - 60 * 24 * 60 * 60 * 1000) } }).catch(() => {});
    return guarded('league', async () => {
        const out = await League.syncSchedule(season, { now, fetcher: opts.fetchHtml });
        if (out.changed.length) cache.invalidate();
        return out;
    });
}

/**
 * Liga ogłasza godziny później niż daty. Gdy mecz jest za mniej niż 3 dni, a godzina nadal jest domyślna,
 * admin dostaje jedno powiadomienie na kolejkę - inaczej typy zamknęłyby się o złej porze.
 * Przy włączonych godzinach ze strony ligi powiadomień nie ma: mecz czeka na liście kontrolnej w panelu.
 */
async function hoursNotice(season, now) {
    if (League.syncEnabled(season)) return 0;
    const soon = (await Match.find({ season: season.year, homeScore: null }).lean()).filter(m => {
        const at = new Date(m.matchDate).getTime();
        return m.timeTbc && !m.isPostponed && !m.voidPredictions && at > now && at - now < 72 * 60 * 60 * 1000;
    });
    let sent = 0;
    for (const round of [...new Set(soon.map(m => Number(m.round)))]) {
        if (!(await push.onceOnly(`hours:${season.year}:${round}`))) continue;
        const list = soon.filter(m => Number(m.round) === round).map(m => `${short(m.homeTeam)} – ${short(m.awayTeam)}`).join(', ');
        sent += await push.notifyAdmins({ title: `🕒 Kolejka ${round}: potwierdź godziny`, body: `${list} — w terminarzu jest godzina domyślna, a po niej liczy się blokada typów.`, url: `/admin#mecze/${round}`, tag: `hours-${round}` });
    }
    return sent;
}

/**
 * Przypomnienia: mecze, których blokada wypada w ciągu REMINDER_MINUTES, a gracz nie ma typu.
 * Jeden push na gracza (lista meczów), każdy mecz przypominany tylko raz (NotificationLog).
 */
function reminderJob(opts = {}) {
    return guarded('reminders', async () => {
        if (!push.isConfigured()) return { ok: true, summary: 'Push wyłączony (brak kluczy VAPID).' };
        const now = opts.now || Date.now();
        const season = await Season.findOne({ isActive: true });
        if (!season || season.isFinished) return { ok: true, summary: 'Brak aktywnego sezonu.' };
        const lockMinutes = S.lockMinutesOf(season);
        await hoursNotice(season, now);

        const matches = (await Match.find({ season: season.year, homeScore: null }).lean()).filter(m => {
            if (m.isPostponed || m.voidPredictions || m.predictionsFrozen) return false;
            const lock = S.lockTime(m, lockMinutes);
            return lock > now && lock <= now + REMINDER_MINUTES * 60 * 1000;
        });
        if (!matches.length) return { ok: true, summary: 'Brak meczów w oknie przypomnień.' };

        // Tylko gracze, którzy mają włączone powiadomienia
        const subscribed = new Set((await PushSubscription.find({ nickname: { $ne: null } }).select('nickname').lean()).map(s => s.nickname));
        const players = (await Player.find({ seasons: season.year, isActive: true }).lean()).filter(p => subscribed.has(p.nickname));
        if (!players.length) return { ok: true, summary: 'Nikt nie ma włączonych powiadomień.' };

        const preds = await Prediction.find({ season: season.year, matchId: { $in: matches.map(m => String(m._id)) } })
            .select('nickname matchId').lean();
        const has = new Set(preds.map(p => `${p.nickname}|${p.matchId}`));

        let sent = 0;
        for (const player of players) {
            const missing = [];
            for (const m of matches) {
                if (has.has(`${player.nickname}|${m._id}`)) continue;
                if (await push.onceOnly(`remind:${m._id}:${player.nickname}`)) missing.push(m);
            }
            if (!missing.length) continue;
            const first = missing.sort((a, b) => new Date(a.matchDate) - new Date(b.matchDate))[0];
            const mins = Math.max(1, Math.round((S.lockTime(first, lockMinutes) - now) / 60000));
            const left = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60 ? `${mins % 60} min` : ''}`.trim() : `${mins} min`;
            const list = missing.map(m => `${short(m.homeTeam)} – ${short(m.awayTeam)}`).join(', ');
            sent += await push.notifyPlayer(player.nickname, {
                title: `⏰ Za ${left} blokada typów!`,
                body: `Nie masz jeszcze typu: ${list}`,
                url: `/typuj.html?id=${player.token}`,
                tag: `remind-${first._id}`,
                urgency: 'high'
            });
        }
        return { ok: true, summary: `Mecze w oknie: ${matches.length}, wysłane przypomnienia: ${sent}.` };
    });
}

/** setInterval dla serwera, który nie śpi (płatny plan / własny VPS / lokalnie). */
function startScheduler() {
    if (process.env.ENABLE_SCHEDULER === 'false') return;
    const scrapeEvery = Number(process.env.SCRAPE_INTERVAL_MINUTES || 60);
    setInterval(() => reminderJob().catch(() => {}), 10 * 60 * 1000).unref();
    setInterval(() => scrapeJob().catch(() => {}), scrapeEvery * 60 * 1000).unref();
    setInterval(() => leagueJob().catch(() => {}), 60 * 60 * 1000).unref();
    setTimeout(() => reminderJob().catch(() => {}), 30 * 1000).unref();
    setTimeout(() => leagueJob().catch(() => {}), 60 * 1000).unref();
    console.log(`⏱️  Zadania w tle: przypomnienia co 10 min, scraper co ${scrapeEvery} min.`);
}

module.exports = { scrapeJob, reminderJob, leagueJob, startScheduler };
