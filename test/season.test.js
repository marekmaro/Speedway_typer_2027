/* ------------------------------------------------------------------
   Prowadzenie sezonu od zera, niezależnie od roku: format, import terminarza, godziny,
   Złoty Kask, faza finałowa, zmiana sponsora, gotowość, ogłoszenia, eksport, dziennik, kopia.
   Uruchom: node test/season.test.js
------------------------------------------------------------------- */
process.env.ADMIN_PASSWORD = 'haslo-sezonu';
process.env.CRON_SECRET = '';
delete process.env.VAPID_PUBLIC_KEY;

const assert = require('assert');
const dbPath = require.resolve('../models/Database');
const db = require('./fake-db')();
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };

const app = require('../server');
const S = require('../services/scoring');
const F = require('../services/format');
const I = require('../services/importer');
const X = require('../services/fixtures');
const { planStage, tieResult } = require('../services/playoff');
const { generateSchedule } = require('../services/schedule');
const { bootstrap, currentYear } = require('../services/seasons');
const { sourceUrls, sanityCheck, buildTeamMatcher } = require('../services/scraper');
const { LEAGUE_URL } = require('../config');
const { seasonReadiness } = require('../services/readiness');
const Scraper = require('../services/scraper');
const jobs = require('../services/jobs');
const cache = require('../services/cache');
const push = require('../services/push');

let passed = 0, failed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; console.error(`  ❌ ${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); process.exitCode = 1; }
}
const group = name => console.log(`\n${name}`);

let base, adminToken;
async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = Buffer.from(await res.arrayBuffer()).toString('utf8');
    let json = {};
    try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
    return { status: res.status, body: json, headers: res.headers, text };
}
const get = url => call('GET', url);
const admin = (url, body) => call('POST', `/api/admin${url}`, body || {}, { 'x-admin-token': adminToken });
const adminGet = url => call('GET', `/api/admin${url}`, undefined, { 'x-admin-token': adminToken });
const ok = r => { assert.strictEqual(r.status, 200, `${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const warsaw = d => new Date(d).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 16);

const Y = currentYear() + 5;           // rok, dla którego aplikacja na pewno nie ma gotowego terminarza
const TEAMS = ['Alfa Lublin', 'Beta Wrocław', 'Gamma Toruń', 'Delta Gorzów', 'Epsilon Leszno', 'Zeta Grudziądz', 'Eta Zielona Góra', 'Theta Bydgoszcz'];
const matchesOf = y => db.Match.find({ season: y });
const one = async (y, h, a, round) => (await matchesOf(y)).find(m => m.homeTeam === h && m.awayTeam === a && (!round || m.round === round));

(async () => {
    const server = app.listen(0);
    await new Promise(r => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;

    group('Format sezonu z liczby drużyn');
    await test('8 drużyn = 14 kolejek + fala finałowa 15–18, 10 drużyn = 18 + 19–22', () => {
        assert.strictEqual(F.regularRoundsFor(8), 14);
        assert.deepStrictEqual(Object.keys(F.defaultStageNames(8)), ['15', '16', '17', '18']);
        assert.deepStrictEqual(Object.keys(F.defaultStageNames(10)), ['19', '20', '21', '22']);
        assert.ok(!/play-down|7\. miejsce/.test(Object.values(F.defaultStageNames(4)).join()), '4 drużyny nie mają play-downu');
    });
    await test('domyślne nazwy podążają za liczbą drużyn, edytowane i rozegrane zostają', () => {
        const s = { teams: TEAMS, stageNames: { ...F.LEGACY_STAGE_NAMES } };
        assert.ok(F.refreshStageNames(s, [{ round: 3 }]));
        assert.strictEqual(Object.keys(s.stageNames).length, 4);
        const played = { teams: TEAMS, stageNames: { ...F.LEGACY_STAGE_NAMES } };
        assert.strictEqual(F.refreshStageNames(played, [{ round: 19 }]), false);
        const own = { teams: TEAMS, stageNames: { 15: 'Moje półfinały' } };
        assert.strictEqual(F.refreshStageNames(own, []), false);
    });
    await test('mecz fazy finałowej jest zaliczony dopiero od 12 biegów (72 pkt)', () => {
        const s = { teams: TEAMS, stageNames: F.defaultStageNames(8) };
        assert.strictEqual(F.minTotalFor(s, 3), 48);
        assert.strictEqual(F.minTotalFor(s, 15), 72);
        assert.strictEqual(sanityCheck(30, 24, 48).blockers.length, 0);
        assert.ok(sanityCheck(30, 24, 72).blockers.length > 0);
    });

    group('Przejście ze starego typera (baza bez sezonów)');
    await test('rundy 15–20, wyniki pucharu, gracze i duplikaty z wersji 1', async () => {
        const raw = (model, list) => list.forEach(d => { model._rows.push(d); });
        const day = r => new Date(Date.UTC(2026, 3, 1 + r * 7));
        raw(db.Match, Array.from({ length: 20 }, (_, i) => ({ _id: `v1m${i + 1}`, round: i + 1, homeTeam: TEAMS[i % 4], awayTeam: TEAMS[4 + (i % 4)], matchDate: day(i + 1), homeScore: 50, awayScore: 40, isMatchOfTheRound: false, isPostponed: false })));
        raw(db.Player, [{ _id: 'v1p1', nickname: 'Dawny', fullName: 'Dawny Gracz', token: '0123456789abcdef' }]);
        raw(db.CupMatch, [{ _id: 'v1c1', stage: 'Finał', roundNumber: 1, player1: 'Dawny', player2: 'Inny', score1: 13, score2: 9 }, { _id: 'v1c2', stage: 'Finał', roundNumber: 2, player1: 'Dawny', player2: 'Inny', score1: null, score2: null }]);
        raw(db.Prediction, [1, 2].map(i => ({ _id: `v1t${i}`, nickname: 'Dawny', matchId: 'v1m1', homePred: 50, awayPred: 40, usedJoker: false, pointsEarned: 5 })));
        try {
            const s = await bootstrap();
            assert.strictEqual(s.year, Number(process.env.LEGACY_SEASON || 2026));
            assert.deepStrictEqual(Object.keys(S.stageNamesOf(s)), ['15', '16', '17', '18', '19', '20'], 'finały z rund 19–20 nie wchodzą do tabeli');
            assert.ok(/Półfinały/.test(S.stageNamesOf(s)[17]) && /Finał/.test(S.stageNamesOf(s)[19]));
            const p = await db.Player.findOne({ nickname: 'Dawny' });
            assert.deepStrictEqual([p.isActive, p.seasons], [true, [s.year]], 'bez tego gracz nie dostaje przypomnień');
            const [played, open] = await db.CupMatch.find({ season: s.year });
            assert.deepStrictEqual([played.autoScore, played.score1, played.score2, open.autoScore], [false, 13, 9, true], 'ręczny wynik pucharu zostaje');
            const r = await seasonReadiness(s);
            assert.strictEqual(r.items.find(i => i.id === 'duplicates').state, 'warn');
            await bootstrap(); // drugi start niczego nie zmienia
            assert.strictEqual((await db.CupMatch.find({ season: s.year })).length, 2);
        } finally { [db.Match, db.Player, db.CupMatch, db.Prediction, db.Season].forEach(m => { m._rows.length = 0; }); }
    });

    group('Świeża instalacja i nowy sezon');
    await test('pusta baza startuje w bieżącym roku, bez wpisanego na stałe sezonu', async () => {
        await bootstrap();
        const s = await db.Season.findOne({ isActive: true });
        assert.strictEqual(s.year, currentYear());
        assert.ok(s.label.includes(String(currentYear())));
    });
    adminToken = (await call('POST', '/api/admin/login', { password: 'haslo-sezonu' })).body.token;
    assert.ok(adminToken);

    await test('propozycja nowego sezonu: bieżący rok po zeszłorocznym, a nie „ostatni + 1” na wyrost', async () => {
        const now = currentYear();
        assert.strictEqual(ok(await adminGet('/season/template')).year, now + 1);
        await db.Season.updateOne({ year: now }, { $set: { year: now - 3, label: `Liga ${now - 3}` } });
        const t = ok(await adminGet('/season/template'));
        assert.strictEqual(t.year, now, 'po dwuletniej przerwie proponujemy bieżący rok');
        assert.ok(t.label.includes(String(now)));
        await db.Season.updateOne({ year: now - 3 }, { $set: { year: Y - 1, label: `Liga ${Y - 1}` } });
        const t2 = ok(await adminGet('/season/template'));
        assert.strictEqual(t2.year, Y);
        assert.strictEqual(t2.label, `Liga ${Y}`);
    });
    await test('nowy sezon dziedziczy punktację, źródła ({rok}) i aliasy, a nazwy rund liczy z drużyn', async () => {
        const prev = await db.Season.findOne({ year: Y - 1 });
        Object.assign(prev, { scoring: { exact: 6, diff: 4, winner: 1, motrBonus: 1, jokerMultiplier: 2, longTermEach: 12, diffTolerance: 1 },
            scraperUrls: [`https://wyniki.example/${Y - 1}/liga`], teamAliases: { [TEAMS[0]]: ['Alfa'], 'Dawna Drużyna': ['Dawna'] }, teams: TEAMS });
        await prev.save();
        ok(await admin('/season', { year: Y, teams: TEAMS }));
        const s = await db.Season.findOne({ year: Y });
        assert.strictEqual(S.scoringOf(s).exact, 6);
        assert.strictEqual(S.scoringOf(s).longTermEach, 12);
        assert.strictEqual(S.scoringOf(s).diffTolerance, 1);
        assert.deepStrictEqual(sourceUrls(s), [`https://wyniki.example/${Y}/liga`]);
        assert.deepStrictEqual(S.mapToObject(s.teamAliases), { [TEAMS[0]]: ['Alfa'] });
        assert.strictEqual(F.formatOf(s).firstFinal, 15);
        assert.strictEqual(!!s.isActive, false, 'nowy sezon nie włącza się sam');
        // punktacja z powrotem na standardową
        s.scoring = { exact: 5, diff: 3, winner: 2, motrBonus: 1, jokerMultiplier: 2, longTermEach: 10, diffTolerance: 0 };
        await s.save();
    });
    await test('aktywacja nie otwiera archiwum i przypomina o niezamkniętym sezonie', async () => {
        const r = ok(await admin('/season/activate', { year: Y }));
        assert.strictEqual(r.previousOpen, Y - 1);
        await db.Season.updateOne({ year: Y - 1 }, { $set: { isFinished: true } });
        const back = ok(await admin('/season/activate', { year: Y - 1 }));
        assert.ok(/archiwum/.test(back.message));
        assert.strictEqual((await db.Season.findOne({ year: Y - 1 })).isFinished, true, 'zamknięty sezon zostaje zamknięty');
        const again = ok(await admin('/season/activate', { year: Y }));
        assert.strictEqual(again.previousOpen, null);
    });
    await test('sezon utworzony przez pomyłkę można usunąć, aktywnego i z typami nie', async () => {
        ok(await admin('/season', { year: Y + 40, teams: TEAMS }));
        assert.strictEqual((await admin('/season/delete', { year: Y })).status, 400);
        ok(await admin('/season/delete', { year: Y + 40 }));
        assert.strictEqual(await db.Season.findOne({ year: Y + 40 }), null);
        assert.strictEqual((await admin('/season/delete', { year: Y + 40 })).status, 404);
    });

    group('Skład sezonu');
    {
        const NICKS = ['Sk1', 'Sk2', 'Sk3', 'Sk4'];
        const tok = i => `5c5c5c5c5c5c5c5c5c5c5c5${i}`;
        const roster = async y => (await db.Player.find({ seasons: y })).map(p => p.nickname).sort();
        const publicRanking = async y => { cache.invalidate(); return ok(await get(`/api/public/data?season=${y}`)).ranking.map(r => r.nickname).sort(); };
        // Stan jak na serwerze po aktualizacji ze starego typera: gracze mają tylko nowy sezon, archiwum nie ma składu
        for (const [i, nickname] of NICKS.entries()) await db.Player.create({ nickname, fullName: '', token: tok(i), seasons: [Y], isActive: true });
        for (const nickname of ['Sk1', 'Sk2', 'Sk3']) await db.Prediction.create({ season: Y - 1, nickname, matchId: 'archiwum', homePred: 46, awayPred: 44 });

        await test('gracze wypisani z sezonu nie wracają po ponownym starcie serwera (aktualizacji)', async () => {
            const r = ok(await admin('/season/players', { season: Y, nicknames: ['Sk1'] }));
            assert.deepStrictEqual([r.added, r.removed], [[], ['Sk2', 'Sk3', 'Sk4']]);
            assert.deepStrictEqual(await roster(Y), ['Sk1']);
            for (let i = 0; i < 3; i++) await bootstrap();
            assert.deepStrictEqual(await roster(Y), ['Sk1']);
            assert.deepStrictEqual(await publicRanking(Y), ['Sk1']);
            assert.deepStrictEqual((await db.Player.findOne({ nickname: 'Sk4' })).seasons, [], 'nikt nie grał - lista zostaje pusta');
        });
        await test('zakończony sezon bez składu odtwarza go z typów (raz, bez graczy, którzy nie grali)', async () => {
            assert.deepStrictEqual(await roster(Y - 1), ['Sk1', 'Sk2', 'Sk3']);
            assert.deepStrictEqual((await db.Player.findOne({ nickname: 'Sk1' })).seasons, [Y - 1, Y]);
        });
        await test('pusty skład sezonu to pusty ranking, a nie wszyscy gracze', async () => {
            ok(await admin('/season/players', { season: Y, nicknames: [] }));
            await bootstrap();
            assert.deepStrictEqual(await publicRanking(Y), []);
            ok(await admin('/season/players', { season: Y, nicknames: ['Sk1', 'Sk2'] }));
            assert.deepStrictEqual(await publicRanking(Y), ['Sk1', 'Sk2']);
            assert.strictEqual((await admin('/season/players', { season: Y })).status, 400, 'bez listy niczego nie zmieniamy');
        });
        await test('otwarty panel wypisanego gracza niczego nie zapisuje i nie dopisuje go z powrotem', async () => {
            const view = ok(await get(`/api/public/player-data?token=${tok(2)}`));
            assert.strictEqual(view.player.inSeason, false);
            assert.deepStrictEqual(view.playerSeasons.map(s => s.year), [Y, Y - 1], 'archiwum dalej ma pod ręką');
            const r = await call('POST', '/api/public/submit-all', { token: tok(2), season: Y, predictions: [], longTerm: { champion: TEAMS[0], bronze: '', relegation: '' } });
            assert.strictEqual(r.status, 403);
            assert.deepStrictEqual(await roster(Y), ['Sk1', 'Sk2']);
            assert.strictEqual(await db.LongTerm.countDocuments({ season: Y, nickname: 'Sk3' }), 0);
        });
        await test('wstrzymane konto: bez typów znika z rankingu, z typami zostaje', async () => {
            ok(await admin('/player/toggle', { nickname: 'Sk2' }));
            assert.deepStrictEqual(await publicRanking(Y), ['Sk1']);
            assert.deepStrictEqual(await publicRanking(Y - 1), ['Sk1', 'Sk2', 'Sk3']);
            await bootstrap();
            assert.strictEqual((await db.Player.findOne({ nickname: 'Sk2' })).isActive, false, 'start serwera nie wznawia konta');
            ok(await admin('/player/toggle', { nickname: 'Sk2' }));
        });
        await test('następny sezon przejmuje skład poprzedniego, a nie wszystkie konta', async () => {
            ok(await admin('/season', { year: Y + 41, teams: TEAMS, copyPlayers: true }));
            assert.deepStrictEqual(await roster(Y + 41), ['Sk1', 'Sk2']);
            ok(await admin('/season/delete', { year: Y + 41 }));
        });
        for (const m of [db.Player, db.Prediction, db.LongTerm]) m._rows.length = 0;
        cache.invalidate();
    }

    group('Import terminarza');
    const TEXT = `1. kolejka (4-6 kwietnia)
        4 kwietnia ${Y}
        18:00 Lublin – Wrocław
        20:30 Toruń – Gorzów ⭐
        6.04
        Leszno - Grudziądz
        Zielona Góra - Bydgoszcz
        2. kolejka
        11.04.${Y}, 18:00 Wrocław – Toruń
        Częstochowa – Lublin 12.04`;
    await test('wklejony tekst: podgląd niczego nie zapisuje i pokazuje nierozpoznane linie', async () => {
        const r = ok(await admin('/schedule-import', { season: Y, text: TEXT, dryRun: true }));
        assert.strictEqual(r.summary.matches, 5);
        assert.strictEqual(r.summary.tbc, 2);
        assert.strictEqual(r.problems.length, 1);
        assert.ok(/Częstochowa/.test(r.problems[0].text));
        assert.strictEqual((await matchesOf(Y)).length, 0);
    });
    await test('zapis: czas polski, brak godziny = domyślna z dopiskiem „do potwierdzenia”', async () => {
        ok(await admin('/schedule-import', { season: Y, text: TEXT }));
        const m = await one(Y, TEAMS[0], TEAMS[1]);
        assert.strictEqual(warsaw(m.matchDate), `${Y}-04-04 18:00`);
        assert.strictEqual(!!m.timeTbc, false);
        assert.strictEqual((await one(Y, TEAMS[2], TEAMS[3])).isMatchOfTheRound, true);
        const tbc = await one(Y, TEAMS[4], TEAMS[5]);
        assert.strictEqual(tbc.timeTbc, true);
        assert.strictEqual(warsaw(tbc.matchDate).slice(0, 10), `${Y}-04-06`);
        const pub = ok(await get(`/api/public/data?season=${Y}`));
        assert.strictEqual(pub.matches.find(x => x._id === String(tbc._id)).timeTbc, true);
    });
    await test('ponowny import poprawia terminy, a typy graczy zostają', async () => {
        const m = await one(Y, TEAMS[4], TEAMS[5]);
        await db.Player.create({ nickname: 'Ala', fullName: '', token: 'aaaaaaaaaaaaaaaaaaaaaaaa', seasons: [Y], isActive: true });
        await db.Player.create({ nickname: 'Bob', fullName: '', token: 'bbbbbbbbbbbbbbbbbbbbbbbb', seasons: [Y], isActive: true });
        await db.Prediction.create({ season: Y, nickname: 'Ala', matchId: String(m._id), homePred: 50, awayPred: 40 });
        const r = ok(await admin('/schedule-import', { season: Y, text: `1. kolejka\n6.04.${Y} 19:15 Leszno – Grudziądz` }));
        assert.strictEqual(r.updated, 1);
        const after = await one(Y, TEAMS[4], TEAMS[5]);
        assert.strictEqual(String(after._id), String(m._id));
        assert.strictEqual(warsaw(after.matchDate), `${Y}-04-06 19:15`);
        assert.strictEqual(after.timeTbc, false);
        assert.strictEqual(after.originalDate, null, 'ustalenie godziny to nie przełożenie');
        assert.strictEqual(await db.Prediction.countDocuments({ season: Y, nickname: 'Ala' }), 1);
    });
    await test('import bez godziny nie cofa godziny już potwierdzonej', async () => {
        ok(await admin('/schedule-import', { season: Y, text: `1. kolejka\n6.04.${Y} Leszno – Grudziądz` }));
        const m = await one(Y, TEAMS[4], TEAMS[5]);
        assert.strictEqual(warsaw(m.matchDate), `${Y}-04-06 19:15`);
        assert.strictEqual(m.timeTbc, false);
    });
    await test('mecz po blokadzie i z wynikiem jest nietykalny dla importu', async () => {
        const [a, b] = [await one(Y, TEAMS[0], TEAMS[1]), await one(Y, TEAMS[2], TEAMS[3])];
        await db.Match.updateOne({ _id: a._id }, { $set: { matchDate: new Date(Date.now() - 3600e3) } });
        await db.Match.updateOne({ _id: b._id }, { $set: { homeScore: 50, awayScore: 40 } });
        const r = ok(await admin('/schedule-import', { season: Y, text: TEXT }));
        assert.strictEqual(r.kept.length, 1);
        assert.strictEqual((await one(Y, TEAMS[2], TEAMS[3])).homeScore, 50);
        await db.Match.updateOne({ _id: a._id }, { $set: { matchDate: I.kickoff(`${Y}-04-04`, '18:00') } });
        await db.Match.updateOne({ _id: b._id }, { $set: { homeScore: null, awayScore: null } });
    });
    await test('ponowny import nie cofa meczu przełożonego na nowy termin', async () => {
        const m = await one(Y, TEAMS[4], TEAMS[5]);
        ok(await admin('/match-edit', { matchId: String(m._id), matchDate: `${Y}-05-20T18:00` }));
        const r = ok(await admin('/schedule-import', { season: Y, text: `1. kolejka\n6.04.${Y} 19:15 Leszno – Grudziądz` }));
        assert.strictEqual(r.updated, 0);
        assert.strictEqual(warsaw((await one(Y, TEAMS[4], TEAMS[5])).matchDate), `${Y}-05-20 18:00`);
        await db.Match.updateOne({ _id: m._id }, { $set: { originalDate: null, matchDate: I.kickoff(`${Y}-04-06`, '19:15') } });
    });
    await test('„usuń brakujące” kasuje tylko mecze bez wyniku i z rundy zasadniczej', async () => {
        const fin = await db.Match.create({ season: Y, round: 15, homeTeam: TEAMS[0], awayTeam: TEAMS[1], matchDate: I.kickoff(`${Y}-09-05`, '18:00') });
        const r = ok(await admin('/schedule-import', { season: Y, text: TEXT.split('2. kolejka')[0], removeMissing: true }));
        assert.strictEqual(r.removed, 1);
        assert.ok(await db.Match.findById(String(fin._id)), 'play-off zostaje');
        await db.Match.deleteOne({ _id: fin._id });
    });
    await test('śmieci zamiast terminarza: błąd ze wskazówką', async () => {
        assert.strictEqual((await admin('/schedule-import', { season: Y, text: 'ala ma kota' })).status, 400);
        assert.strictEqual((await admin('/schedule-import', { season: Y, text: '[{"round":' })).status, 400);
        assert.strictEqual((await admin('/schedule-import', { season: Y, text: '' })).status, 400);
    });

    group('Oficjalna strona ligi');
    // układ jak na ekstraliga.pl: sam skrót drużyny, w kafelku raz runda, raz godzina i wynik, w rewanżu suma dwumeczu
    const tile = (h, mid, a) => `<a href="/se/mecz/1"><div><div><img alt="${h}"><span class="x">${h}</span></div><div>${mid}</div><div><span>${a}</span></div></div></a>`;
    const score = (h, a, when, agg = '') => `<span><span>${h}</span> : <span>${a}</span></span>${agg ? `<span>[ <span>${agg[0]}</span> : <span>${agg[1]}</span> ]</span>` : ''}<span><span>${when}</span></span><span>9302<!-- --> <!-- -->widzów</span>`;
    const page = rounds => `<html><body><nav><a>PGE</a><a>Tabela</a></nav><h2>Część zasadnicza</h2>${rounds.map(([r, ...tiles]) => `<div><h2>Runda<!-- --> <!-- -->${r}</h2><div>${tiles.join('')}</div></div>`).join('')}<footer>Kontakt PL</footer></body></html>`;
    const day1 = `<span><span>04.04.</span></span><span>Runda<!-- --> <!-- -->1</span>`;
    const PAGE = page([[1, tile('LUB', '<span><span>04.04. 18:00</span></span>', 'WRO'), tile('TOR', day1, 'GOR'), tile('LES', '<span><span>06.04. 19:15</span></span>', 'GRU'), tile('ZIE', '<span><span>06.04.</span></span>', 'BYD')],
        [15, `<div>Półfinał 1</div><div>05.09.</div>`], [19, tile('POZ', '<span><span>27.09. 19:30</span></span>', 'GOR')]]);
    await test('skróty: ZIE to Zielona Góra, GOR to Gorzów, a „tor” w zdaniu to nie Toruń', () => {
        const m = buildTeamMatcher([...TEAMS, 'Stal Rzeszów'], { [TEAMS[2]]: ['APA'] });
        assert.deepStrictEqual(['ZIE', 'GOR', 'TOR', 'APA', 'RZE', 'POZ'].map(c => m.teamByCode(c)), [TEAMS[6], TEAMS[3], TEAMS[2], TEAMS[2], 'Stal Rzeszów', null]);
        assert.strictEqual(m.expandCodes('tor w Lublinie, LUB'), `tor w Lublinie, ${TEAMS[0]}`);
        assert.strictEqual(buildTeamMatcher(['Stal Gorzów', 'Start Gniezno', 'Wilki Krosno', 'Kolejarz Krobia']).teamByCode('KRO'), null, 'dwuznaczny skrót = nie zgadujemy');
    });
    await test('wyniki ze strony ligi: skróty, suma dwumeczu i baraż z drużyną spoza ligi', () => {
        const html = page([[1, tile('LES', score(59, 31, '10.04. 18:00'), 'WRO')], [16, tile('GOR', score(47, 43, '04.09. 20:30', [89, 91]), 'ZIE'), tile('GRU', score(56, 34, '04.09. 19:30', [109, 71]), 'LUB')], [19, tile('POZ', score(47, 43, '27.09. 19:30'), 'GOR')]]);
        const c = Scraper.extractCandidates(html, buildTeamMatcher(TEAMS));
        assert.deepStrictEqual([...new Set(c.map(x => `${x.home} ${x.homeScore}:${x.awayScore} ${x.away}`))].sort(), [`${TEAMS[3]} 47:43 ${TEAMS[6]}`, `${TEAMS[4]} 59:31 ${TEAMS[1]}`, `${TEAMS[5]} 56:34 ${TEAMS[0]}`].sort());
        assert.ok(c.every(x => !x.ambiguous));
    });
    await test('terminarz ze strony ligi: podgląd pokazuje zmiany, zapis bierze to, co było w podglądzie', async () => {
        const real = Scraper.fetchHtml, asked = [];
        let html = PAGE;
        Scraper.fetchHtml = async url => { asked.push(url); return html; };
        try {
            const p = ok(await admin('/schedule-import', { season: Y, league: true, dryRun: true }));
            assert.ok(asked[0].endsWith(`/${Y}`), asked[0]);
            assert.strictEqual(p.summary.matches, 4);
            assert.deepStrictEqual([p.problems.length, /POZ/.test(p.problems[0].text)], [1, true]);
            const by = h => p.matches.find(m => m.homeTeam === h);
            assert.deepStrictEqual([by(TEAMS[0]).status, by(TEAMS[2]).status, by(TEAMS[6]).status], ['same', 'same', 'same'], 'znana godzina nie jest kasowana, gdy strona ma sam dzień');
            assert.strictEqual((await matchesOf(Y)).length, 4, 'podgląd niczego nie zapisuje');
            html = PAGE.replace('06.04.</span>', '06.04. 17:00</span>'); // liga podała godzinę
            const q = ok(await admin('/schedule-import', { season: Y, league: true, dryRun: true }));
            assert.deepStrictEqual([q.summary.added, q.summary.changed], [0, 1]);
            html = '<html>awaria</html>';
            const saved = ok(await admin('/schedule-import', { season: Y, league: true }));
            assert.strictEqual(saved.updated, 1);
            const m = await one(Y, TEAMS[6], TEAMS[7]);
            assert.deepStrictEqual([warsaw(m.matchDate), m.timeTbc, m.originalDate || null], [`${Y}-04-06 17:00`, false, null]);
            Scraper.fetchHtml = async () => { throw new Error('HTTP 403'); };
            const bad = await admin('/schedule-import', { season: Y, league: true, dryRun: true });
            assert.strictEqual(bad.status, 502);
            assert.ok(/wklej/.test(bad.body.error), 'awaria strony = wskazówka, co zrobić');
        } finally { Scraper.fetchHtml = real; }
        await db.Match.updateOne({ homeTeam: TEAMS[6], season: Y }, { $set: { timeTbc: true, matchDate: I.kickoff(`${Y}-04-06`) } });
    });
    await test('godziny same ze strony ligi: uzupełnia, nie nadpisuje ręcznej zmiany, nowy termin ligi wygrywa, bez powiadomień', async () => {
        const season = await db.Season.findOne({ year: Y });
        const t0 = Date.UTC(Y, 1, 1), DAY = 86400e3, sent = [];
        push._setSenderForTests(async (sub, body) => { sent.push(body); });
        const run = (html, day, extra = {}) => jobs.leagueJob({ season, now: t0 + day * DAY, force: true, fetchHtml: async () => html, ...extra });
        const m = () => one(Y, TEAMS[6], TEAMS[7]);
        const at = when => PAGE.replace('06.04.</span>', `${when}</span>`);
        const state = async () => { const x = await m(); return [warsaw(x.matchDate), !!x.timeTbc, x.originalDate || null]; };
        const count = (await matchesOf(Y)).length;

        assert.deepStrictEqual((await run(PAGE, 0)).changed, [], 'sam dzień na stronie nic nie zmienia');
        const out = await run(at('06.04. 17:00'), 1);
        assert.strictEqual(out.changed.length, 1, out.summary);
        assert.deepStrictEqual(await state(), [`${Y}-04-06 17:00`, false, null]);
        assert.strictEqual((await matchesOf(Y)).length, count, 'nowych meczów nie dopisuje');

        ok(await admin('/match-edit', { matchId: String((await m())._id), matchDate: I.kickoff(`${Y}-04-06`, '19:00') }));
        assert.strictEqual((await run(at('06.04. 17:00'), 2)).changed.length, 0);
        assert.strictEqual((await state())[0], `${Y}-04-06 19:00`, 'zmiana admina zostaje');
        await run(at('07.04. 20:00'), 3);
        assert.strictEqual((await state())[0], `${Y}-04-07 20:00`, 'liga podała coś nowego');

        const strange = await run('<html>przebudowa strony</html>', 4);
        assert.deepStrictEqual([strange.ok, strange.changed.length], [false, 0]);
        assert.strictEqual((await state())[0], `${Y}-04-07 20:00`);
        assert.strictEqual(sent.length, 0, 'żadnych powiadomień');
        assert.ok((await adminGet(`/log?season=${Y}`)).text.includes('nowe terminy'), 'ślad w dzienniku zmian');
    });
    await test('godziny: po blokadzie decyduje admin; sprawdzanie raz na dobę, a przy wyłączonej opcji wcale', async () => {
        const season = await db.Season.findOne({ year: Y });
        const m = await one(Y, TEAMS[6], TEAMS[7]);
        const fetchHtml = async () => PAGE.replace('06.04.</span>', '09.04. 18:00</span>');
        m.predictionsFrozen = true;
        const out = await jobs.leagueJob({ season, now: Date.UTC(Y, 1, 10), force: true, fetchHtml });
        assert.deepStrictEqual([out.changed.length, out.waiting.length], [0, 1]);
        assert.ok(/zdecyduj ręcznie/.test(out.summary));
        m.predictionsFrozen = false;
        const last = (await db.JobRun.find({ job: 'league' })).slice(-1)[0], ran = new Date(last.createdAt || Date.now()).getTime();
        await db.JobRun.deleteMany({ job: 'league' });
        await db.JobRun.create({ job: 'league', ok: true, createdAt: new Date(ran) });
        assert.strictEqual(await jobs.leagueJob({ season, now: ran + 5 * 3600e3, fetchHtml }), null, 'za wcześnie');
        season.leagueSync = false;
        assert.strictEqual(await jobs.leagueJob({ season, now: ran + 48 * 3600e3, fetchHtml }), null, 'wyłączone');
        season.leagueSync = true;
        assert.ok(await jobs.leagueJob({ season, now: ran + 25 * 3600e3, fetchHtml }));
        await db.Match.updateOne({ homeTeam: TEAMS[6], season: Y }, { $set: { timeTbc: true, matchDate: I.kickoff(`${Y}-04-06`), originalDate: null, leagueSeen: undefined } });
    });
    await test('lista bez numerów kolejek (np. SportoweFakty) trafia w istniejące mecze i nie zmienia im kolejek', async () => {
        const text = `Nadchodzące\n${`06.04.${Y}`}\n17:30\n${TEAMS[6]}\n-\n${TEAMS[7]}\n-`;
        const m = await one(Y, TEAMS[6], TEAMS[7]);
        const round = m.round;
        m.round = 5;
        try {
            const p = ok(await admin('/schedule-import', { season: Y, text, dryRun: true }));
            assert.deepStrictEqual([p.summary.added, p.summary.changed], [0, 1]);
            ok(await admin('/schedule-import', { season: Y, text }));
            const after = await one(Y, TEAMS[6], TEAMS[7]);
            assert.deepStrictEqual([after.round, warsaw(after.matchDate), after.timeTbc], [5, `${Y}-04-06 17:30`, false]);
        } finally {
            m.round = round;
            await db.Match.updateOne({ homeTeam: TEAMS[6], season: Y }, { $set: { timeTbc: true, matchDate: I.kickoff(`${Y}-04-06`) } });
        }
    });
    await test('sezon bez wskazanego źródła bierze wyniki ze strony ligi, a lista kontrolna to potwierdza', async () => {
        const season = await db.Season.findOne({ year: Y });
        const keep = season.scraperUrls;
        season.scraperUrls = [];
        try {
            assert.deepStrictEqual(sourceUrls(season), [LEAGUE_URL.replace('{rok}', Y)]);
            const item = (await seasonReadiness(season)).items.find(i => i.id === 'scraper');
            assert.deepStrictEqual([item.state, /ekstraliga\.pl/.test(item.title)], ['ok', true]);
        } finally { season.scraperUrls = keep; }
    });
    await test('ta sama strona skopiowana w przeglądarce i wklejona jako tekst', () => {
        const pasted = `Tabela\nCZĘŚĆ ZASADNICZA\nRUNDA 1\n\nLUB\n04.04. 18:00\nWRO\nTOR\n04.04.\nRunda 1\nGOR\nLES\n59 : 31\n06.04. 19:15\n11000 widzów\nGRU`;
        const r = I.parseSchedule(pasted, { year: Y, teams: TEAMS });
        assert.deepStrictEqual(r.matches.map(m => [m.round, m.homeTeam, m.awayTeam, warsaw(m.matchDate), m.timeTbc]), [
            [1, TEAMS[0], TEAMS[1], `${Y}-04-04 18:00`, false], [1, TEAMS[2], TEAMS[3], warsaw(I.kickoff(`${Y}-04-04`)), true], [1, TEAMS[4], TEAMS[5], `${Y}-04-06 19:15`, false]]);
        const glued = I.parseSchedule('Runda 1\nLES\n59 : 3106.04. 19:1511000 widzów\nGRU\nTOR\n04.04.Runda 1\nGOR', { year: Y, teams: TEAMS });
        assert.deepStrictEqual(glued.matches.map(m => [warsaw(m.matchDate).slice(0, 10), m.timeTbc]), [[`${Y}-04-06`, false], [`${Y}-04-04`, true]], 'sklejone linie też działają');
    });
    await test('nowy sezon bez wskazanych źródeł dostaje stronę ligi, a SCRAPER_URLS ma pierwszeństwo', async () => {
        const prev = await db.Season.findOne({ year: Y });
        const keep = prev.scraperUrls;
        prev.scraperUrls = [];
        ok(await admin('/season', { year: Y + 30, teams: TEAMS }));
        assert.deepStrictEqual(sourceUrls(await db.Season.findOne({ year: Y + 30 })), [LEAGUE_URL.replace('{rok}', Y + 30)]);
        ok(await admin('/season/delete', { year: Y + 30 }));
        process.env.SCRAPER_URLS = 'https://inny.example/wyniki';
        try {
            ok(await admin('/season', { year: Y + 30, teams: TEAMS }));
            assert.deepStrictEqual(sourceUrls(await db.Season.findOne({ year: Y + 30 })), ['https://inny.example/wyniki']);
        } finally { delete process.env.SCRAPER_URLS; }
        ok(await admin('/season/delete', { year: Y + 30 }));
        prev.scraperUrls = keep;
    });

    group('Gotowe terminarze (data/terminarz-<rok>.json)');
    await test('każdy plik w data/ to kompletna runda zasadnicza z właściwego roku', () => {
        assert.ok(I.presetYears().length > 0);
        for (const year of I.presetYears()) {
            const p = I.expandPreset(I.readPreset(year));
            const audit = F.auditFixtures(p.matches, p.teams, F.regularRoundsFor(p.teams.length));
            assert.strictEqual(audit.regular, audit.expected, `${year}: liczba meczów`);
            assert.deepStrictEqual([audit.missing, audit.doubled, audit.clashes], [[], [], []], `${year}: pary`);
            assert.ok(p.matches.every(m => new Date(m.matchDate).getFullYear() === year), `${year}: daty`);
        }
    });
    await test('wczytanie jednym przyciskiem; plik z innego roku jest odrzucany', async () => {
        const year = I.presetYears()[0];
        if (!(await db.Season.findOne({ year }))) ok(await admin('/season', { year }));
        const r = ok(await admin('/schedule-import', { season: year, preset: year }));
        assert.strictEqual(r.added, r.summary.matches);
        const again = ok(await admin('/schedule-import', { season: year, preset: year }));
        assert.strictEqual(again.added + again.updated, 0, 'drugi raz nic nie zmienia');
        const s = await db.Season.findOne({ year });
        assert.strictEqual(s.teams.length, r.summary.teams.length);
        assert.strictEqual((await admin('/schedule-import', { season: Y, preset: year })).status, 400);
    });

    group('Kolejka: godziny i Złoty Kask');
    await test('godziny całej kolejki naraz, bez napisu „przełożony”', async () => {
        const ms = (await matchesOf(Y)).filter(m => m.round === 1);
        const r = ok(await admin('/round-edit', { season: Y, matches: ms.map((m, i) => ({ matchId: String(m._id), matchDate: `${Y}-04-0${4 + i}T17:00`, timeTbc: false })) }));
        assert.strictEqual(r.changed, 4);
        const after = (await matchesOf(Y)).filter(m => m.round === 1);
        assert.deepStrictEqual(after.map(m => warsaw(m.matchDate)).sort(), [4, 5, 6, 7].map(d => `${Y}-04-0${d} 17:00`));
        assert.ok(after.every(m => !m.originalDate && !m.timeTbc));
    });
    await test('przesunięcie meczu po blokadzie w edycji kolejki zamraża jawne typy', async () => {
        const m = await one(Y, TEAMS[0], TEAMS[1]);
        await db.Match.updateOne({ _id: m._id }, { $set: { matchDate: new Date(Date.now() - 60e3) } });
        const r = ok(await admin('/round-edit', { season: Y, matches: [{ matchId: String(m._id), matchDate: `${Y}-05-01T18:00` }] }));
        assert.strictEqual(r.frozen.length, 1);
        assert.strictEqual((await one(Y, TEAMS[0], TEAMS[1])).predictionsFrozen, true);
        await db.Match.updateOne({ _id: m._id }, { $set: { predictionsFrozen: false, originalDate: null, matchDate: I.kickoff(`${Y}-04-04`, '18:00') } });
    });
    await test('edycja meczu: ta sama data z inną godziną to nie przełożenie, inny dzień już tak', async () => {
        const m = await one(Y, TEAMS[0], TEAMS[1]);
        ok(await admin('/match-edit', { matchId: String(m._id), matchDate: `${Y}-04-04T20:30` }));
        assert.strictEqual((await one(Y, TEAMS[0], TEAMS[1])).originalDate, null);
        ok(await admin('/match-edit', { matchId: String(m._id), matchDate: `${Y}-04-08T20:30` }));
        assert.ok((await one(Y, TEAMS[0], TEAMS[1])).originalDate);
    });
    await test('Złoty Kask: uzupełnia tylko kolejki, które go nie mają', async () => {
        const s = await db.Season.findOne({ year: Y });
        await X.applySchedule(s, I.parseSchedule(`2. kolejka\n12.04.${Y}\nWrocław – Toruń\nGorzów – Lublin`, { year: Y, teams: TEAMS }).matches);
        const r = ok(await admin('/kask-fill', { season: Y }));
        assert.deepStrictEqual(r.picked.map(p => p.round), [2]);
        const kask = (await matchesOf(Y)).filter(m => m.isMatchOfTheRound);
        assert.deepStrictEqual(kask.map(m => m.round).sort(), [1, 2]);
        assert.strictEqual(ok(await admin('/kask-fill', { season: Y })).picked.length, 0);
    });
    await test('admin dostaje jedno przypomnienie o niepotwierdzonych godzinach', async () => {
        const sent = [];
        push._setSenderForTests(async (sub, body) => { sent.push(JSON.parse(body)); });
        await db.PushSubscription.create({ endpoint: 'https://push.example/adm', isAdmin: true, nickname: null, keys: { p256dh: 'x', auth: 'y' } });
        const m = await one(Y, TEAMS[1], TEAMS[2]);
        const now = new Date(m.matchDate).getTime() - 24 * 3600e3;
        const s = await db.Season.findOne({ year: Y });
        const count = () => sent.filter(x => /potwierdź godziny/.test(x.title)).length;
        await jobs.reminderJob({ now });
        assert.strictEqual(count(), 0, 'godziny same ze strony ligi = bez powiadomień');
        s.leagueSync = false;
        await jobs.reminderJob({ now });
        await jobs.reminderJob({ now: now + 600e3 });
        s.leagueSync = true;
        assert.strictEqual(count(), 1);
    });

    group('Zasady i drużyny sezonu');
    await test('nazwy rund: bez dziur, bez nienazwanych rund po nich, edycja działa', async () => {
        assert.strictEqual((await admin('/season/settings', { season: Y, stageNames: { 15: 'A', 17: 'B' } })).status, 400);
        await db.Match.create({ season: Y, round: 19, homeTeam: TEAMS[0], awayTeam: TEAMS[3], matchDate: I.kickoff(`${Y}-10-01`, '18:00') });
        assert.strictEqual((await admin('/season/settings', { season: Y, stageNames: { 15: 'A', 16: 'B' } })).status, 400);
        await db.Match.deleteMany({ season: Y, round: 19 });
        ok(await admin('/season/settings', { season: Y, label: 'Nasza liga', stageNames: { 15: 'Ćwierćfinał', 16: 'Rewanż' } }));
        const s = await db.Season.findOne({ year: Y });
        assert.strictEqual(s.label, 'Nasza liga');
        assert.deepStrictEqual(S.playoffRoundsOf(s).sort(), [15, 16]);
        ok(await admin('/season/settings', { season: Y, stageNames: F.defaultStageNames(8) }));
    });
    await test('zmiana sponsora: mecze, typy sezonowe, korekty i aliasy idą za drużyną', async () => {
        await db.LongTerm.create({ season: Y, nickname: 'Ala', champion: TEAMS[0], bronze: TEAMS[1], relegation: TEAMS[2] });
        ok(await admin('/season/settings', { season: Y, standingsAdjustments: [{ team: TEAMS[0], points: -1, reason: 'kara' }] }));
        const to = 'Nowy Sponsor Alfa Lublin';
        ok(await admin('/team-rename', { season: Y, from: TEAMS[0], to }));
        const ms = await matchesOf(Y);
        assert.ok(!ms.some(m => [m.homeTeam, m.awayTeam].includes(TEAMS[0])));
        assert.strictEqual((await db.LongTerm.findOne({ season: Y, nickname: 'Ala' })).champion, to);
        const s = await db.Season.findOne({ year: Y });
        assert.strictEqual(s.standingsAdjustments[0].team, to);
        assert.deepStrictEqual(S.mapToObject(s.teamAliases)[to], ['Alfa']);
        assert.strictEqual((await admin('/team-rename', { season: Y, from: to, to: TEAMS[1] })).status, 409);
        // kropka w nazwie sponsora (klucz mapy w Mongo jej nie dopuszcza)
        const dotted = 'Klub Sp. z o.o. Alfa Lublin';
        const games = name => matchesOf(Y).then(list => list.filter(m => [m.homeTeam, m.awayTeam].includes(name)).length);
        const before = await games(to);
        ok(await admin('/team-rename', { season: Y, from: to, to: dotted }));
        assert.deepStrictEqual([await games(dotted), await games(to)], [before, 0]);
        assert.ok(before > 0);
        ok(await admin('/season/settings', { season: Y, teamAliases: { [dotted]: ['Alfa', 'Alfa S.A.'] } }));
        assert.deepStrictEqual(S.mapToObject((await db.Season.findOne({ year: Y })).teamAliases)[dotted], ['Alfa', 'Alfa S.A.']);
        ok(await admin('/season/settings', { season: Y, teamAliases: { [dotted]: ['Alfa'] } }));
        ok(await admin('/team-rename', { season: Y, from: dotted, to: TEAMS[0] }));
        ok(await admin('/season/settings', { season: Y, standingsAdjustments: [] }));
    });
    await test('typy sezonowe są jawne dla admina jeszcze przed startem, publicznie nie', async () => {
        const list = ok(await adminGet(`/longterms?season=${Y}`));
        assert.strictEqual(list.find(l => l.nickname === 'Ala').champion, TEAMS[0]);
        assert.ok(!(await get(`/api/public/data?season=${Y}`)).text.includes('"champion":"Alfa Lublin"'));
    });

    group('Faza finałowa');
    /** Rozegrana runda zasadnicza: drużyna o niższym indeksie zawsze wygrywa, więc tabela = kolejność TEAMS. */
    await test('plan z tabeli: 1–4, 2–3, 5–8, 6–7, pierwszy mecz u niżej sklasyfikowanego', async () => {
        await db.Match.deleteMany({ season: Y });
        for (const m of generateSchedule({ teams: TEAMS, startDate: `${Y}-04-04` })) {
            const strong = TEAMS.indexOf(m.homeTeam) < TEAMS.indexOf(m.awayTeam);
            await db.Match.create({ season: Y, ...m, matchDate: new Date(m.matchDate), homeScore: strong ? 50 : 40, awayScore: strong ? 40 : 50 });
        }
        const p = ok(await adminGet(`/playoff-plan?season=${Y}&stage=first`));
        assert.deepStrictEqual(p.rounds, [15, 16]);
        assert.ok(p.ready, p.warnings.join());
        assert.deepStrictEqual(p.ties.map(t => [t.kind, t.home, t.away]), [
            ['semi', TEAMS[3], TEAMS[0]], ['semi', TEAMS[2], TEAMS[1]], ['down', TEAMS[7], TEAMS[4]], ['down', TEAMS[6], TEAMS[5]]]);
        assert.ok(p.ties.every(t => t.dates.length === 2 && t.dates[0] < t.dates[1] && t.dates[0] > `${Y}-06-01`));
    });
    const save = (stage, ties) => admin('/playoff-create', { season: Y, stage, ties: ties.map((t, i) => ({ kind: t.kind, home: t.home, away: t.away, leg1: `${Y}-${stage === 'first' ? '09-0' : '10-0'}${1 + i}T18:00`, leg2: `${Y}-${stage === 'first' ? '09-1' : '10-1'}${1 + i}T18:00` })) });
    await test('zapis par, bez podwójnych drużyn i bez dubli przy powtórce', async () => {
        const p = ok(await adminGet(`/playoff-plan?season=${Y}&stage=first`));
        assert.strictEqual((await save('first', [p.ties[0], { ...p.ties[1], home: p.ties[0].home }])).status, 400);
        assert.strictEqual(ok(await save('first', p.ties)).added, 8);
        assert.strictEqual(ok(await save('first', p.ties)).added, 0);
        const table = ok(await get(`/api/public/data?season=${Y}`)).standings;
        assert.ok(table.every(t => t.matches === 14), 'faza finałowa nie zmienia tabeli');
    });
    await test('finały z sumy dwumeczów; nierozstrzygnięty dwumecz = plan niegotowy', async () => {
        assert.strictEqual(ok(await adminGet(`/playoff-plan?season=${Y}&stage=second`)).ready, false);
        const s = await db.Season.findOne({ year: Y });
        for (const m of (await matchesOf(Y)).filter(x => x.round >= 15)) {
            // sensacja: 4. drużyna eliminuje lidera, reszta zgodnie z tabelą
            const up = [m.homeTeam, m.awayTeam].includes(TEAMS[3]) ? TEAMS[3] : TEAMS[Math.min(TEAMS.indexOf(m.homeTeam), TEAMS.indexOf(m.awayTeam))];
            ok(await admin('/result', { matchId: String(m._id), homeScore: m.homeTeam === up ? 48 : 42, awayScore: m.homeTeam === up ? 42 : 48 }));
        }
        const p = planStage(s, await matchesOf(Y), 'second');
        assert.ok(p.ready, p.warnings.join());
        const tie = k => { const t = p.ties.find(x => x.kind === k); return [t.home, t.away]; };
        assert.deepStrictEqual(p.rounds, [17, 18]);
        assert.deepStrictEqual(tie('final'), [TEAMS[3], TEAMS[1]]);
        assert.deepStrictEqual(tie('bronze'), [TEAMS[2], TEAMS[0]]);
        assert.deepStrictEqual(tie('seventh'), [TEAMS[7], TEAMS[6]]);
        assert.strictEqual(ok(await save('second', p.ties)).added, 6);
    });
    await test('remis w dwumeczu: awans wyżej sklasyfikowanego i ostrzeżenie', () => {
        const legs = [{ round: 15, homeTeam: 'A', awayTeam: 'B', homeScore: 46, awayScore: 44 }, { round: 16, homeTeam: 'B', awayTeam: 'A', homeScore: 46, awayScore: 44 }];
        const r = tieResult('A', 'B', legs, [15, 16], t => (t === 'B' ? 1 : 4));
        assert.deepStrictEqual([r.drawn, r.winner, r.loser], [true, 'B', 'A']);
    });
    await test('czyszczenie rund bez podania numeru usuwa tylko fazę finałową', async () => {
        const r = ok(await admin('/clean-rounds', { season: Y }));
        assert.ok(/14 meczów od kolejki 15/.test(r.message), r.message);
        assert.strictEqual((await matchesOf(Y)).length, 56);
    });

    group('Gotowość, ogłoszenia, eksport, dziennik');
    await test('lista kontrolna wykrywa brak terminarza, zły rok i zły układ rund', async () => {
        ok(await admin('/season', { year: Y + 1, teams: TEAMS }));
        const by = async y => Object.fromEntries(ok(await adminGet(`/season/readiness?season=${y}`)).items.map(i => [i.id, i]));
        let r = await by(Y + 1);
        assert.strictEqual(r.schedule.state, 'todo');
        assert.strictEqual(r.players.state, 'todo');
        assert.strictEqual(r.previous.state, 'warn');
        await db.Match.create({ season: Y + 1, round: 1, homeTeam: TEAMS[0], awayTeam: TEAMS[1], matchDate: I.kickoff(`${Y}-04-04`, '18:00') });
        ok(await admin('/season/settings', { season: Y + 1, stageNames: { 9: 'Finał' } }));
        r = await by(Y + 1);
        assert.strictEqual(r.year.state, 'todo');
        assert.strictEqual(r.format.state, 'warn');
        assert.strictEqual((await by(Y)).schedule.state, 'ok');
    });
    await test('ogłoszenie: widać je publicznie, znika po wyczyszczeniu', async () => {
        ok(await admin('/announcement', { season: Y, text: 'Kolejka 3 w sobotę!' }));
        assert.strictEqual(ok(await get(`/api/public/data?season=${Y}`)).season.announcement.text, 'Kolejka 3 w sobotę!');
        ok(await admin('/announcement', { season: Y, text: '' }));
        assert.strictEqual(ok(await get(`/api/public/data?season=${Y}`)).season.announcement, null);
    });
    await test('eksport CSV: BOM, średniki, neutralizacja formuł, bez tokenów', async () => {
        await db.Player.create({ nickname: '=HYPERLINK("x")', fullName: '', token: 'cccccccccccccccccccccccc', seasons: [Y], isActive: true });
        for (const what of ['ranking', 'predictions', 'schedule']) {
            const r = await adminGet(`/export?season=${Y}&what=${what}`);
            assert.strictEqual(r.status, 200);
            assert.ok(r.text.includes(';') && !r.text.includes('aaaaaaaaaaaaaaaaaaaaaaaa'));
        }
        const csv = (await adminGet(`/export?season=${Y}&what=ranking`)).text;
        assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), csv.slice(0, 400));
        assert.strictEqual((await adminGet(`/export?season=${Y}&what=hasla`)).status, 400);
        assert.strictEqual((await get('/api/admin/export')).status, 401);
        ok(await admin('/delete-player', { nickname: '=HYPERLINK("x")' }));
    });
    await test('dziennik zapisuje zmiany (z poprzednim typem), bez podglądów i bez linków graczy', async () => {
        const m = await one(Y, TEAMS[0], TEAMS[1]);
        ok(await admin('/predict', { season: Y, nickname: 'Bob', matchId: String(m._id), homePred: 51, awayPred: 39 }));
        ok(await admin('/predict', { season: Y, nickname: 'Bob', matchId: String(m._id), homePred: 47, awayPred: 43 }));
        await new Promise(r => setTimeout(r, 20));
        const log = ok(await adminGet('/log'));
        const row = log.find(l => /47:43/.test(l.summary));
        assert.ok(row && /było: 51:39/.test(row.summary), JSON.stringify(row));
        assert.ok(!JSON.stringify(log).includes('aaaaaaaaaaaaaaaaaaaaaaaa'));
        const before = log.length;
        await admin('/schedule-import', { season: Y, text: TEXT, dryRun: true });
        assert.strictEqual(ok(await adminGet('/log')).length, before);
    });

    group('Naprawione błędy panelu');
    await test('usunięcie gracza zabiera też jego pary pucharowe', async () => {
        await db.CupMatch.create({ season: Y, roundNumber: 1, player1: 'Ala', player2: 'Bob' });
        ok(await admin('/delete-player', { nickname: 'Bob', onlySeason: Y }));
        assert.strictEqual(await db.CupMatch.countDocuments({ season: Y }), 0);
    });
    await test('poprawka typu sezonowego po rozliczeniu od razu przelicza punkty', async () => {
        const s = await db.Season.findOne({ year: Y });
        s.results = { champion: TEAMS[3], bronze: '', relegation: '' };
        await s.save();
        ok(await admin('/longterm', { season: Y, nickname: 'Ala', champion: TEAMS[3], bronze: '', relegation: '' }));
        assert.strictEqual((await db.LongTerm.findOne({ season: Y, nickname: 'Ala' })).pointsEarned, 10);
    });
    await test('uszkodzona kopia w trybie „zastąp” nie kasuje bazy', async () => {
        const before = await db.Match.countDocuments({});
        const bad = [{ matches: [] }, { matches: [{}], seasons: [{ _id: '1' }], players: [{ _id: '1' }] }, { matches: [], seasons: 'x' }, {}];
        for (const backup of bad) assert.strictEqual((await admin('/restore', { backup, mode: 'replace' })).status, 400);
        assert.strictEqual(await db.Match.countDocuments({}), before);
        // awaria zapisu w połowie: poprzednie dane wracają w całości
        const full = ok(await adminGet('/backup'));
        const real = db.Match.updateOne;
        let n = 0;
        db.Match.updateOne = (...args) => { if (++n === 5) throw new Error('awaria zapisu'); return real.apply(db.Match, args); };
        const error = console.error;
        console.error = () => {};
        const r = await admin('/restore', { backup: full, mode: 'replace' });
        console.error = error;
        db.Match.updateOne = real;
        assert.strictEqual(r.status, 500);
        assert.ok(/Przywrócono poprzednie dane/.test(r.body.error));
        assert.strictEqual(await db.Match.countDocuments({}), before);
    });

    await test('nazwa sezonu z innym rokiem jest odrzucana, a e-mail w VAPID_SUBJECT nie wymaga „mailto:”', async () => {
        const before = (await db.Season.findOne({ year: Y })).label;
        const r = await admin('/season/settings', { season: Y, label: `PGE Ekstraliga ${Y + 1}` });
        assert.strictEqual(r.status, 400);
        assert.ok(r.body.error.includes(String(Y)) && r.body.error.includes(String(Y + 1)));
        assert.strictEqual((await db.Season.findOne({ year: Y })).label, before);
        assert.strictEqual((await admin('/season', { year: Y + 7, label: `Liga ${Y}` })).status, 400);
        assert.strictEqual(await db.Season.countDocuments({ year: Y + 7 }), 0);
        for (const label of [`Liga ${Y}`, `Sezon ${Y - 1}/${Y}`, 'Nasza liga', before]) ok(await admin('/season/settings', { season: Y, label }));

        const { vapidSubject } = require('../services/push');
        assert.strictEqual(vapidSubject(' ktos@example.com '), 'mailto:ktos@example.com');
        assert.strictEqual(vapidSubject('mailto:ktos@example.com'), 'mailto:ktos@example.com');
        assert.strictEqual(vapidSubject('https://example.com/a@b'), 'https://example.com/a@b');
        assert.strictEqual(vapidSubject(''), 'mailto:admin@example.com');
    });

    console.log(`\n${passed} testów przeszło.${failed ? ` ${failed} NIE.` : ''}\n`);
    server.close();
    process.exit(failed ? 1 : 0);
})();
