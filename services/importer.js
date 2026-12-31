/* ------------------------------------------------------------------
   Import terminarza z czegokolwiek: tekstu skopiowanego ze strony ligi lub klubu, arkusza (CSV),
   JSON-a albo gotowego pliku data/terminarz-<rok>.json. Zawsze zwraca listę meczów + listę kłopotów,
   więc panel może pokazać podgląd, zanim cokolwiek trafi do bazy.

   Tekst czytamy linia po linii:
     "1. kolejka"                                  -> numer kolejki dla kolejnych linii
     "9 kwietnia (piątek)", "09.04.2027"           -> data dla kolejnych linii
     "18:00 Motor Lublin – Sparta Wrocław"         -> mecz (data i kolejka z nagłówków)
     "3;2027-04-23;20:30;Stal Gorzów;Motor Lublin" -> wszystko w jednej linii
   Brak godziny = ostrożna godzina domyślna + znacznik "godzina do potwierdzenia" (timeTbc).
   Drużyny rozpoznajemy po mieście i przydomku, więc nazwa sponsora nie ma znaczenia.
   Osobny układ ma oficjalna strona ligi (same skróty drużyn, każdy w swojej linii) - czyta go parseLeague,
   tak samo ze strony pobranej przez serwer, jak i z tekstu skopiowanego w przeglądarce.
------------------------------------------------------------------- */
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const { DEFAULT_KICKOFF } = require('../config');
const { warsawDate } = require('./schedule');
const { normalize, buildTeamMatcher } = require('./teams');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MONTHS = ['styczen', 'luty', 'marzec', 'kwiecien', 'maj', 'czerwiec', 'lipiec', 'sierpien', 'wrzesien', 'pazdziernik', 'listopad', 'grudzien'];
const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'wrzesnia', 'pazdziernika', 'listopada', 'grudnia'];
const MONTH_RE = [...MONTHS_GEN, ...MONTHS].join('|');
const monthNo = w => (MONTHS_GEN.indexOf(w) + 1) || (MONTHS.indexOf(w) + 1);

const pad = n => String(n).padStart(2, '0');
const isoDay = (y, m, d) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};
const weekdayOf = day => new Date(`${day}T12:00:00Z`).getUTCDay();

/** "2027-04-09" + "18:00" (czas polski) -> Date; bez godziny - domyślna dla dnia tygodnia. */
function kickoff(day, time, defaults = DEFAULT_KICKOFF) {
    const [y, m, d] = day.split('-').map(Number);
    const [hh, mm] = String(time || defaults[weekdayOf(day)] || '18:00').split(':').map(Number);
    return warsawDate(y, m, d, hh, mm);
}

/** Wycina z linii datę, godzinę i numer kolejki. Zwraca też resztę tekstu (tam szukamy drużyn). */
function readLine(raw, year) {
    // małe litery bez polskich znaków; kropki i ukośniki zostają, bo są w datach
    let s = ` ${raw.replace(/\t/g, ' ; ').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')} `.replace(/\s+/g, ' ');
    const out = { round: null, day: null, time: null, kask: /⭐|zloty kask|\*/.test(s), range: false };
    const take = (re, fn) => { const m = re.exec(s); if (m && fn(m) !== false) { s = s.replace(m[0], ' ; '); return true; } return false; };

    take(/(?:^|[\s;,(])(\d{1,2})\s*\.?\s*(?:kolejk\w*|rund\w*)/, m => { out.round = Number(m[1]); })
        || take(/(?:kolejk\w*|rund\w*)\s*(?:nr\s*)?(\d{1,2})(?!\s*[.:/]\d)/, m => { out.round = Number(m[1]); })
        || take(/^\s*r(\d{1,2})\b|^\s*(\d{1,2})\s*[;|,]/, m => { out.round = Number(m[1] || m[2]); });

    // zakres dni ("9-11 kwietnia", "09-11.04", "09.04 - 11.04") nie mówi, kiedy jest konkretny mecz
    take(new RegExp(`\\d{1,2}(?:\\s+(?:${MONTH_RE}))?\\s*[-–—/]\\s*\\d{1,2}\\s+(?:${MONTH_RE})(?:\\s+20\\d\\d)?`), () => { out.range = true; })
        || take(/\d{1,2}(?:\.\d{1,2})?\.?\s*[-–—]\s*\d{1,2}\.(?:0?[1-9]|1[0-2])(?!\d)(?:\.(?:20\d\d)?)?/, () => { out.range = true; });

    const setDay = (y, m, d) => {
        const day = isoDay(y || year, m, d);
        if (!day) return false;
        out.day = day;
        return true;
    };
    take(/(20\d\d)-(\d{1,2})-(\d{1,2})(?:t(\d{2}):(\d{2})\S*)?/, m => {
        if (!setDay(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
        if (m[4]) out.time = `${m[4]}:${m[5]}`;
        return true;
    })
        || take(new RegExp(`(\\d{1,2})\\s+(${MONTH_RE})(?:\\s+(20\\d\\d))?(?:\\s*r\\.?(?=\\s))?`), m => setDay(Number(m[3]) || 0, monthNo(m[2]), Number(m[1])))
        || take(/(?<![\d:.])(\d{1,2})[./](0?[1-9]|1[0-2])(?!\d)(?:[./](20\d\d))?\.?(?:\s*r\.?(?=\s))?/, m => setDay(Number(m[3]) || 0, Number(m[2]), Number(m[1])));

    if (!out.time) take(/(?:godz\.?\s*|g\.\s*)?(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d])/, m => { out.time = `${pad(m[1])}:${m[2]}`; });
    out.rest = s;
    return out;
}

const WEEKDAYS = /\b(poniedzialek|wtorek|sroda|czwartek|piatek|sobota|niedziela|pon|wt|sr|czw|pt|sob|nd|niedz|godz|stadion|canal|eleven|tvp)\b\.?/g;

/**
 * Tekst -> { matches, problems }.
 * opts: { year, teams (pełne nazwy sezonu), aliases, defaults (godziny domyślne) }
 */
function parseText(text, { year, teams = [], aliases = {}, defaults = DEFAULT_KICKOFF }) {
    const matcher = buildTeamMatcher(teams, aliases);
    const matches = [], problems = [];
    let round = null, day = null, autoRound = 0, usedInAuto = new Set();
    let explicitRound = false;
    let loneTime = null;   // godzina w osobnej linii, nad meczem
    let half = null;       // drużyna w osobnej linii - czeka na rywala (tak kopiują się tabele ze stron)

    const flushHalf = () => {
        if (half && half.suspicious) problems.push({ line: half.line, text: half.text, reason: `Rozpoznano tylko jedną drużynę (${half.team}).` });
        half = null;
    };
    const add = (home, away, time, kask, line, text) => {
        if (!day) { problems.push({ line, text, reason: 'Brak daty (w linii ani w nagłówku nad meczem).' }); return; }
        if (Number(day.slice(0, 4)) !== year) { problems.push({ line, text, reason: `Data z roku ${day.slice(0, 4)}, a sezon to ${year} — pominięto.` }); return; }
        let useRound = round;
        if (!explicitRound) {
            // bez numerów kolejek: nowa kolejka zaczyna się, gdy któraś drużyna gra drugi raz
            if (!autoRound || usedInAuto.has(home) || usedInAuto.has(away)) { autoRound++; usedInAuto = new Set(); }
            usedInAuto.add(home); usedInAuto.add(away);
            useRound = autoRound;
        }
        matches.push({
            round: useRound, homeTeam: home, awayTeam: away,
            matchDate: kickoff(day, time, defaults).toISOString(), timeTbc: !time,
            ...(kask ? { isMatchOfTheRound: true } : {})
        });
    };

    String(text || '').split(/\r?\n/).forEach((raw, i) => {
        const line = raw.replace(/\u00a0/g, ' ').trim();
        if (!line) return;
        const no = i + 1;
        const r = readLine(line, year);
        if (r.round !== null) { round = r.round; explicitRound = true; if (!r.day) day = null; }
        if (r.range) day = null;
        if (r.day) day = r.day;

        // nazwy drużyn: w reszcie linii, bez dat, godzin i numeru kolejki
        const rest = normalize(r.rest.replace(WEEKDAYS, ' '));
        const found = teams.map(t => ({ t, pos: matcher.positionIn(rest, t) })).filter(x => x.pos >= 0).sort((x, y) => x.pos - y.pos);
        if (!found.length) { // nagłówek, data, godzina albo tekst nie na temat
            if (r.round !== null || r.day) { flushHalf(); loneTime = null; }
            if (r.time) loneTime = r.time;
            return;
        }
        if (found.length > 2) { flushHalf(); problems.push({ line: no, text: line, reason: 'Więcej niż dwie drużyny w jednej linii — rozdziel mecze na osobne linie.' }); return; }
        if (found.length === 1) {
            const team = found[0].t;
            const time = r.time || loneTime;
            // druga połowa meczu: rywal w jednej z kolejnych linii
            if (half && half.team !== team && !half.suspicious && no - half.line <= 4) {
                const h = half;
                half = null;
                add(h.team, team, h.time || time, h.kask || r.kask, h.line, `${h.text} – ${line}`);
                loneTime = null;
                return;
            }
            flushHalf();
            half = { team, line: no, text: line, time, kask: r.kask, suspicious: /\S\s*[-–—]\s+\S|\bvs\b/.test(r.rest.replace(/^[\s;]+|[\s;]+$/g, '')) };
            return;
        }
        flushHalf();
        add(found[0].t, found[1].t, r.time || loneTime, r.kask, no, line);
        loneTime = null;
    });
    flushHalf();
    return { matches, problems, autoRounds: !explicitRound && matches.length > 0 };
}

/* ---------------- oficjalna strona ligi ---------------- */

const CODE_LINE = /^\p{Lu}{3}$/u;
const ROUND_LINE = /^runda\s*(\d{1,2})$/i;
// data bywa sklejona z sąsiednim tekstem ("59 : 3110.04. 18:0011000 widzów") - zależy to od przeglądarki
const DATE_IN_LINE = /([0-3]\d)\.([01]\d)\.(?:\s?(20\d\d)(?!\d))?(?:\s*([0-2]\d):([0-5]\d))?/;

/** Strona -> linie tekstu: każdy element osobno, tak jak kopiuje je przeglądarka. */
function htmlToLines(html) {
    const $ = cheerio.load(String(html || ''));
    $('script, style, noscript, svg, iframe, head').remove();
    const lines = [];
    let buf = '';
    const flush = () => { const t = buf.replace(/\s+/g, ' ').trim(); if (t) lines.push(t); buf = ''; };
    const walk = node => {
        if (node.type === 'text') { buf += node.data; return; }
        if (!node.children) return; // komentarze
        if (node.type === 'tag') flush();
        node.children.forEach(walk);
        if (node.type === 'tag') flush();
    };
    $.root().contents().each((_, n) => walk(n));
    flush();
    return lines;
}

/** Czy to terminarz w układzie strony ligi: numery rund i skróty drużyn w osobnych liniach. */
const looksLikeLeague = lines => lines.some(l => ROUND_LINE.test(l)) && lines.filter(l => CODE_LINE.test(l)).length >= 4;

/**
 * Linie ze strony ligi -> { matches, problems }: "Runda 1", "BYD", "09.04. 18:00", "LES".
 * Wyniki, frekwencja i pary jeszcze bez drużyn ("Półfinał 1") są pomijane.
 */
function parseLeague(lines, { year, teams = [], aliases = {}, defaults = DEFAULT_KICKOFF }) {
    const matcher = buildTeamMatcher(teams, aliases);
    const matches = [], problems = [];
    let round = null, open = null;
    lines.forEach((raw, i) => {
        const line = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        const r = ROUND_LINE.exec(line);
        if (r) { if (Number(r[1]) !== round) open = null; round = Number(r[1]); return; }
        if (round === null) return; // menu nad terminarzem
        const d = open && DATE_IN_LINE.exec(line);
        if (d) {
            Object.assign(open, { day: isoDay(Number(d[3]) || year, Number(d[2]), Number(d[1])), time: d[4] ? `${pad(d[4])}:${d[5]}` : null });
            return;
        }
        if (!CODE_LINE.test(line)) return;
        if (!open) { open = { code: line, line: i + 1 }; return; }
        const { code, day, time } = open, text = `Runda ${round}: ${code} – ${line}`, at = open.line;
        open = null;
        const [home, away] = [matcher.teamByCode(code), matcher.teamByCode(line)];
        const reason = !home || !away ? `Skrót ${!home ? code : line} nie pasuje do żadnej drużyny sezonu (baraż albo zmiana w lidze).`
            : home === away ? 'Oba skróty wskazują tę samą drużynę.' : !day ? 'Brak daty meczu.'
            : Number(day.slice(0, 4)) !== year ? `Data z roku ${day.slice(0, 4)}, a sezon to ${year} — pominięto.` : null;
        if (reason) { problems.push({ line: at, text, reason }); return; }
        matches.push({ round, homeTeam: home, awayTeam: away, matchDate: kickoff(day, time, defaults).toISOString(), timeTbc: !time });
    });
    return { matches, problems, autoRounds: false };
}

/** Data z JSON-a. Zapis bez strefy ("2027-04-09T18:00") to czas polski, a nie czas serwera. */
function parseDate(v) {
    const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2})?)?$/.exec(String(v || '').trim());
    if (local) return isoDay(...local[1].split('-').map(Number)) ? kickoff(local[1], local[2]) : new Date(NaN);
    return new Date(v);
}

/** Tablica obiektów (JSON) -> { matches, problems }. Nieznane pola są ignorowane. */
function parseRows(rows, { year }) {
    const matches = [], problems = [];
    rows.forEach((m, i) => {
        const date = parseDate(m && m.matchDate);
        const round = Number(m && m.round);
        const home = String((m && m.homeTeam) || '').trim(), away = String((m && m.awayTeam) || '').trim();
        const bad = !Number.isInteger(round) || round < 1 || round > 99 ? 'zły numer kolejki'
            : !home || !away ? 'brak drużyny' : home === away ? 'drużyna gra sama ze sobą' : isNaN(date.getTime()) ? 'zła data' : null;
        if (bad) { problems.push({ line: i + 1, text: `${home || '?'} – ${away || '?'}`, reason: `Pozycja ${i + 1}: ${bad}.` }); return; }
        if (date.getFullYear() !== year) { problems.push({ line: i + 1, text: `${home} – ${away}`, reason: `Data z roku ${date.getFullYear()}, a sezon to ${year} — pominięto.` }); return; }
        matches.push({
            round, homeTeam: home, awayTeam: away, matchDate: date.toISOString(), timeTbc: !!m.timeTbc,
            ...(m.isMatchOfTheRound !== undefined ? { isMatchOfTheRound: !!m.isMatchOfTheRound } : {}),
            ...(m.note !== undefined ? { note: String(m.note).slice(0, 300) } : {})
        });
    });
    return { matches, problems };
}

/* ---------------- gotowe terminarze (data/terminarz-<rok>.json) ---------------- */

/** Lata, dla których jest gotowy terminarz. Dodanie pliku na kolejny rok = przycisk w panelu, bez zmian w kodzie. */
function presetYears(dir = DATA_DIR) {
    try {
        return fs.readdirSync(dir).map(f => /^terminarz-(\d{4})\.json$/.exec(f)).filter(Boolean).map(m => Number(m[1])).sort((a, b) => b - a);
    } catch (e) { return []; }
}

function readPreset(year, dir = DATA_DIR) {
    if (!presetYears(dir).includes(Number(year))) return null;
    return JSON.parse(fs.readFileSync(path.join(dir, `terminarz-${Number(year)}.json`), 'utf8'));
}

/** Zwięzły zapis pliku ("2027-04-09 BYD-LES", opcjonalnie "18:00" po dacie) -> pełne mecze. */
function expandPreset(preset) {
    const matches = [];
    preset.rounds.forEach((list, i) => list.forEach(entry => {
        const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))? (\w+)-(\w+)$/.exec(entry);
        if (!m || !preset.teams[m[3]] || !preset.teams[m[4]]) throw new Error(`Terminarz ${preset.year}: niepoprawny wpis „${entry}”.`);
        const venue = (preset.venues || {})[m[3]];
        matches.push({
            round: i + 1, homeTeam: preset.teams[m[3]], awayTeam: preset.teams[m[4]],
            matchDate: kickoff(m[1], m[2], preset.defaultTimes || DEFAULT_KICKOFF).toISOString(), timeTbc: !m[2],
            ...(venue ? { note: `Mecz w: ${venue}` } : {})
        });
    }));
    return { matches, problems: [], teams: Object.values(preset.teams), label: preset.label, source: preset.source, info: preset.note, finals: preset.finals || null };
}

/** Jedno wejście dla panelu: rozpoznaje JSON, plik-terminarz albo zwykły tekst. */
function parseSchedule(input, opts) {
    const text = String(input || '').trim();
    if (/^[[{]/.test(text)) {
        let json;
        try { json = JSON.parse(text); } catch (e) { return { matches: [], problems: [{ line: 0, text: '', reason: `To nie jest poprawny JSON: ${e.message}` }] }; }
        if (Array.isArray(json)) return parseRows(json, opts);
        if (json && Array.isArray(json.rounds) && json.teams) return expandPreset(json);
        if (json && Array.isArray(json.schedule)) return parseRows(json.schedule, opts);
        return { matches: [], problems: [{ line: 0, text: '', reason: 'Nieznany układ JSON (oczekiwano tablicy meczów).' }] };
    }
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return looksLikeLeague(lines) ? parseLeague(lines, opts) : parseText(text, opts);
}

module.exports = { parseSchedule, parseText, parseLeague, htmlToLines, parseDate, readLine, kickoff, presetYears, readPreset, expandPreset };
