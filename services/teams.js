/* ------------------------------------------------------------------
   Rozpoznawanie drużyn w dowolnym tekście (strona z wynikami, wklejony terminarz).
   Liczą się miasto i przydomek, a nie pełna nazwa - sponsorzy zmieniają się co roku.
------------------------------------------------------------------- */

function normalize(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/ł/g, 'l')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9:\-–]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Słowa, które nic nie mówią o drużynie. */
const STOP = new Set(['ks', 'kz', 'kms', 'tz', 'zks', 'rks', 'sa', 'team', 'speedway', 'zuzel', 'klub', 'oil', 'grupa', 'the', 'pge']);

/** Drugi człon nazwy miasta: skrót bierze się z pierwszego ("Zielona Góra" to ZIE, a GOR to Gorzów). */
const TOWN_SECOND = new Set(['gora', 'wielkopolski', 'wielkopolska', 'wlkp', 'podlaski', 'podlaska', 'slaski', 'slaska', 'malopolski', 'mazowiecki']);
const CODE_RE = /(?<![\p{L}\d])\p{Lu}{3}(?![\p{L}\d])/gu;

/**
 * Dla każdej drużyny sezonu lista aliasów: słowa występujące TYLKO w jej nazwie
 * (np. "lublin", "motor") + ręczne aliasy admina. Słowa wspólne dla dwóch drużyn
 * (np. "stal", "unia") są pomijane, bo byłyby dwuznaczne.
 */
function buildTeamMatcher(teams, extraAliases = {}) {
    const tokensOf = name => normalize(name).split(' ').filter(t => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));
    const owners = {};
    teams.forEach(team => new Set(tokensOf(team)).forEach(t => { (owners[t] = owners[t] || new Set()).add(team); }));

    const aliases = {};
    teams.forEach(team => {
        const own = tokensOf(team).filter(t => owners[t].size === 1);
        const extra = (extraAliases[team] || []).map(normalize).filter(Boolean);
        aliases[team] = [...new Set([...extra, ...own])];
    });

    /** Pierwsza pozycja drużyny w tekście albo -1. Pojedyncze słowa łapią też odmianę ("Spartę", "Lublinie"). */
    function positionIn(normText, team) {
        let best = -1;
        for (const alias of aliases[team] || []) {
            const stem = !alias.includes(' ') && alias.length >= 5 ? alias.slice(0, -1) : alias;
            const re = new RegExp(`(?:^| )${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${alias.includes(' ') ? '' : '[a-z]{0,3}'}(?= |$)`);
            const m = re.exec(normText);
            if (m && (best === -1 || m.index < best)) best = m.index;
        }
        return best;
    }

    /**
     * Drużyna po skrócie ze strony ligi ("BYD", "ZIE") albo null. Skrót to trzy pierwsze litery miasta (ostatnie słowo nazwy);
     * alias admina ma pierwszeństwo. Gdy pasuje do dwóch drużyn, nie zgadujemy.
     */
    const townOf = team => tokensOf(team).filter(t => !TOWN_SECOND.has(t)).pop() || '';
    function teamByCode(code) {
        const c = normalize(code);
        const only = list => (list.length === 1 ? list[0] : null);
        return only(teams.filter(t => (extraAliases[t] || []).some(a => normalize(a) === c)))
            || only(teams.filter(t => townOf(t).startsWith(c)))
            || only(teams.filter(t => aliases[t].some(a => a.startsWith(c) && !TOWN_SECOND.has(a))));
    }

    /** Zamienia skróty w tekście na pełne nazwy. Tylko wielkie litery: "tor" w zdaniu to tor, a nie Toruń. */
    const expandCodes = text => String(text).replace(CODE_RE, code => teamByCode(code) || code);

    return { aliases, positionIn, teamByCode, expandCodes, teams };
}

module.exports = { normalize, buildTeamMatcher };
