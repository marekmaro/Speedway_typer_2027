// Centralne miejsce na stałe całej aplikacji.
// Zmieniasz tu -> zmienia się wszędzie (serwer + frontend przez /api/public/config).

const DEFAULT_SCORING = {
    exact: 5,          // dokładny wynik
    diff: 3,           // dobry zwycięzca + dokładna różnica
    winner: 2,         // dobry zwycięzca
    motrBonus: 1,      // Złoty Kask (mecz kolejki) - dodatkowy punkt przy 5 lub 3 pkt
    jokerMultiplier: 2,// Joker mnoży cały dorobek z meczu
    longTermEach: 10,  // za każdy trafiony typ długoterminowy
    // Tolerancja różnicy (pkt): 0 = różnica musi się zgadzać co do punktu. W żużlu suma to prawie zawsze 90,
    // więc wtedy "trafiona różnica" = dokładny wynik i 3 pkt prawie nie występują (symulacja: 0% typów).
    // Np. 4 = różnica typu w granicach ±4 od różnicy meczu (wynik gospodarzy ±2) daje 3 pkt (ok. 20% typów).
    diffTolerance: 0
};

const num = (v, def) => (v === undefined || v === '' || isNaN(Number(v)) ? def : Number(v));

module.exports = {
    // Ile minut przed pierwszym biegiem zamykamy typowanie (nowe sezony).
    // Stare sezony z polem lockHours działają dalej, dopóki admin nie ustawi minut.
    DEFAULT_LOCK_MINUTES: 1,

    // Wartość z wersji 2 - używana tylko dla sezonów, które nie mają lockMinutes
    DEFAULT_LOCK_HOURS: 24,

    // Maksymalna liczba punktów meczowych jaką można wpisać (żużel: 15 biegów)
    MAX_SCORE: 75,

    // Suma punktów obu drużyn w pełnym meczu: 15 biegów x (3+2+1+0) = 90.
    // Mniej = upadki, wykluczenia, defekty albo mecz przerwany.
    FULL_MATCH_TOTAL: 90,
    // Kiedy przerwany mecz jest zaliczony (regulamin DMP): po 8 biegach w rundzie zasadniczej (8 x 6 = 48 pkt),
    // po 12 biegach w fazie finałowej (12 x 6 = 72 pkt). Poniżej tego wynik nie jest wiarygodny.
    MIN_VALID_TOTAL: 48,
    MIN_VALID_TOTAL_FINALS: 72,

    // Domyślna punktacja nowego sezonu
    DEFAULT_SCORING,

    // Domyślna godzina pierwszego biegu, gdy liga podała tylko dzień (0 = niedziela ... 6 = sobota, czas polski).
    // Celowo najwcześniejsza zwyczajowa: blokada nigdy nie wypadnie po starcie meczu.
    DEFAULT_KICKOFF: { 0: '16:00', 1: '18:00', 2: '18:00', 3: '18:00', 4: '18:00', 5: '18:00', 6: '16:00' },

    // Domyślna nazwa ligi w etykiecie nowego sezonu ("PGE Ekstraliga 2028")
    LEAGUE_NAME: process.env.LEAGUE_NAME || 'PGE Ekstraliga',

    // Oficjalny terminarz i wyniki ligi ({rok} = rok sezonu): źródło wyników, gdy nie wskazano innego,
    // codzienne godziny meczów i przycisk "Sprawdź na stronie ligi" w panelu.
    LEAGUE_URL: process.env.LEAGUE_URL || 'https://ekstraliga.pl/se/terminarz-i-wyniki/pgee/{rok}',

    // Sezon, którym stemplowane są stare dane przy pierwszym uruchomieniu v2
    LEGACY_SEASON: Number(process.env.LEGACY_SEASON || 2026),

    // Ważność sesji admina (ms)
    ADMIN_SESSION_TTL: 8 * 60 * 60 * 1000,

    // ---- zadania w tle ----
    // Przypomnienie push: ile minut przed blokadą typów
    REMINDER_MINUTES: num(process.env.REMINDER_MINUTES, 120),
    // Scraper bierze pod uwagę mecze, które zaczęły się co najmniej tyle minut temu
    // (żeby nie złapać wyniku "na żywo" w trakcie meczu)
    SCRAPE_MIN_AGE_MINUTES: num(process.env.SCRAPE_MIN_AGE_MINUTES, 150),
    // ... i nie starsze niż tyle dni (stare zaległości admin wpisuje ręcznie)
    SCRAPE_MAX_AGE_DAYS: num(process.env.SCRAPE_MAX_AGE_DAYS, 14),
    // Automatyczne zatwierdzanie: ile minut źródło musi podawać ten sam wynik (czyli co najmniej dwa pobrania)
    AUTO_APPROVE_AFTER_MINUTES: num(process.env.AUTO_APPROVE_AFTER_MINUTES, 20)
};
