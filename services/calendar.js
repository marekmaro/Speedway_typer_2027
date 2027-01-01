/* ------------------------------------------------------------------
   Terminarz w formacie iCalendar (RFC 5545): subskrypcja (iPhone, Google) albo plik (Android, Outlook).
   Adres nie zawiera linku gracza - to te same dane, które widać na stronie głównej.
   Bez ?season= zawsze pokazuje aktywny sezon, więc subskrypcja działa też w kolejnych latach.
------------------------------------------------------------------- */
const S = require('./scoring');
const { shortName: short } = require('./names');
const { hasResult, dayOf } = require('./fixtures');

const MIN = 60 * 1000;
const MATCH_LENGTH = 120 * MIN;
/** Dozwolone przypomnienia: ile minut przed zamknięciem typów. */
const ALARMS = [30, 60, 120, 180, 1440];

const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Linia pliku nie może mieć ponad 75 bajtów - dłuższą zawijamy (bez cięcia polskich liter w połowie). */
function fold(line) {
    const out = [];
    let cur = '', size = 0;
    for (const ch of line) {
        const n = Buffer.byteLength(ch);
        if (size + n > 74) { out.push(cur); cur = ' '; size = 1; }
        cur += ch; size += n;
    }
    out.push(cur);
    return out.join('\r\n');
}

/** Odstęp w zapisie iCalendar: -PT2H30M, PT13H. */
function trigger(ms) {
    const min = Math.round(Math.abs(ms) / MIN), h = Math.floor(min / 60), m = min % 60;
    return `${ms < 0 ? '-' : ''}PT${h ? `${h}H` : ''}${m || !h ? `${m}M` : ''}`;
}

/** Północ w Warszawie dnia, w którym jest podana chwila. */
function midnight(d) {
    const [h, m, s] = new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Europe/Warsaw' }).split(':').map(Number);
    return Math.floor(new Date(d).getTime() / 1000) * 1000 - ((h * 60 + m) * 60 + s) * 1000;
}
const dateOnly = d => dayOf(d).replace(/-/g, '');
/** Następny dzień kalendarzowy (koniec wydarzenia całodniowego). */
const nextDay = d => new Date(new Date(`${dayOf(d)}T00:00:00Z`).getTime() + 24 * 60 * MIN).toISOString().slice(0, 10).replace(/-/g, '');

const parseAlarms = value => [...new Set(String(value ?? '').split(',').map(Number))].filter(n => ALARMS.includes(n)).slice(0, 3);

function event(m, { alarms, lockMinutes, site, host, now, stageNames }) {
    const start = new Date(m.matchDate).getTime();
    const lock = S.lockTime(m, lockMinutes);
    const done = hasResult(m);
    const stage = (stageNames || {})[m.round];
    const time = new Date(lock).toLocaleTimeString('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit' });
    const about = [
        `${stage || `Kolejka ${m.round}`}${m.isMatchOfTheRound ? ' · Złoty Kask' : ''}`,
        done ? `Wynik ${m.homeScore}:${m.awayScore}` : m.timeTbc ? 'Liga nie podała jeszcze godziny.' : `Typy zamykają się o ${time}.`,
        site
    ];
    const lines = [
        'BEGIN:VEVENT',
        `UID:mecz-${m._id}@${host}`,
        `DTSTAMP:${utc(m.updatedAt || now)}`,
        `SEQUENCE:${Math.floor(new Date(m.updatedAt || 0).getTime() / 1000)}`,
        ...(m.timeTbc && !done
            ? [`DTSTART;VALUE=DATE:${dateOnly(start)}`, `DTEND;VALUE=DATE:${nextDay(start)}`, 'TRANSP:TRANSPARENT']
            : [`DTSTART:${utc(start)}`, `DTEND:${utc(start + MATCH_LENGTH)}`]),
        `SUMMARY:${esc(`🏁 ${short(m.homeTeam)} – ${short(m.awayTeam)}${done ? ` ${m.homeScore}:${m.awayScore}` : m.timeTbc ? ' (godz. ?)' : ''}`)}`,
        `DESCRIPTION:${esc(about.join('\n'))}`,
        `URL:${site}`
    ];
    if (!done && start > now) {
        const from = m.timeTbc ? midnight(start) : start; // wydarzenie całodniowe zaczyna się o północy
        for (const min of alarms) {
            lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:${trigger(lock - min * MIN - from)}`,
                `DESCRIPTION:${esc(`Wytypuj: ${short(m.homeTeam)} – ${short(m.awayTeam)}`)}`, 'END:VALARM');
        }
    }
    lines.push('END:VEVENT');
    return lines;
}

/** Cały sezon. Mecze bez terminu i odwołane pomijamy - wrócą, gdy będą miały datę. */
function buildCalendar(season, matches, { alarms = [], site, now = Date.now() }) {
    const opts = { alarms, site, now, host: new URL(site).hostname, lockMinutes: S.lockMinutesOf(season), stageNames: S.stageNamesOf(season) };
    const list = matches.filter(m => m.matchDate && !m.isPostponed && (!m.voidPredictions || m.isWalkover))
        .sort((a, b) => new Date(a.matchDate) - new Date(b.matchDate));
    return [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zuzlowy Typer//Terminarz//PL', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        `X-WR-CALNAME:${esc(`Żużlowy Typer · ${season.label || season.year}`)}`, 'X-WR-TIMEZONE:Europe/Warsaw',
        'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
        ...list.flatMap(m => event(m, opts)),
        'END:VCALENDAR'
    ].map(fold).join('\r\n') + '\r\n';
}

module.exports = { buildCalendar, parseAlarms, ALARMS };
