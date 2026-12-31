# Symulacja ligi — Żużlowy Typer

Wygenerowano poleceniem `npm run symulacja` (seed 2027). Cały sezon trwał w symulacji 8.6 s, Monte Carlo 2000 sezonów — 11.1 s.

**Jak to działa.** Symulacja uruchamia prawdziwą aplikację (`server.js`, wszystkie trasy API) na bazie w pamięci i przesuwa zegar serwera. Typerzy wysyłają typy tak jak telefon (`/api/public/submit-all`), admin zatwierdza wyniki ze scrapera, przekłada mecze po deszczu, wpisuje walkowery, rozstawia Puchar Typerów, dodaje play-off i zamyka sezon. Wyniki meczów powstają bieg po biegu (15 biegów, 3-2-1-0, upadki i defekty), a scraper czyta je z dwóch fikcyjnych portali (tabela całego sezonu i lista ostatnich wyników — z literówkami, opóźnieniami i awarią). Po każdej kolejce symulacja **niezależnie** przelicza punkty, ranking, tabelę i puchar i porównuje je z tym, co pokazuje API.

**Wynik: ✅ wszystko zgodne** — 49 163 sprawdzeń w 1105 zdarzeniach.

## 1. Sezon 2027 rozegrany w aplikacji

Terminarz rundy zasadniczej to prawdziwy terminarz 2027 wgrany w panelu (`data/terminarz-2027.json`), a pary fazy finałowej układa kreator „Faza finałowa”.

- **945** zapisanych typów w **384** zapisach, **29** typów odrzuconych po blokadzie, 4 rezygnacji (wyczyszczone pola), 1 typ podany SMS-em i wpisany przez admina
- Joker: 14 ustawień/przeniesień, 1 odmowa przeniesienia z rozpoczętego meczu, Joker zwrócony po walkowerze
- Wyniki: 150 uruchomień scrapera, 70 wyników do zatwierdzenia, 57 zatwierdzonych przyciskiem „Zatwierdź wszystkie bez uwag”, 12 pojedynczo (po sprawdzeniu protokołu), 1 wpisanych ręcznie (brak w źródłach)
- Deszcz i zdarzenia: 2 przełożenia przed blokadą, 4 po blokadzie (typy zamrożone, 6 nieudane próby zmiany), 2 walkowery (w tym jeden po proteście, już po rozliczeniu), 1 korekta wyniku przez ligę
- Powiadomienia: 92 przypomnień o brakujących typach, łącznie 538 wiadomości push; admin logował się 56 razy (sesja wygasa po 8 h)
- Inne: 70 prób podejrzenia cudzych typów przed blokadą (zawsze zakryte), 2 zapisy wstrzymanego gracza (odrzucone), typy sezonowe po starcie ligi — odrzucone

### Tabela po rundzie zasadniczej

| # | Drużyna | M | Pkt | Bonus | +/- |
|---|---|---|---|---|---|
| 1 | Motor Lublin | 14 | **34** | 7 | +241 |
| 2 | Sparta Wrocław | 14 | **27** | 6 | +116 |
| 3 | Toruń | 14 | **25** | 5 | +109 |
| 4 | GKM Grudziądz | 14 | **12** | 2 | -89 |
| 5 | Polonia Bydgoszcz | 14 | **10** | 2 | -45 |
| 6 | Stal Gorzów | 14 | **10** | 2 | -104 |
| 7 | Falubaz Zielona Góra | 14 | **10** | 1 | -98 |
| 8 | Unia Leszno | 14 | **10** | 1 | -130 |

**Play-off:** 🥇 Mistrz Polski **Motor Lublin**, 🥉 brąz Sparta Wrocław, baraż Unia Leszno, spadek Falubaz Zielona Góra.

### Ranking typerów na koniec sezonu

| # | Typer | Styl | Pkt | 🎯 | ± | Joker | Sezonowe |
|---|---|---|---|---|---|---|---|
| 1 | **Statystyk** | liczy z tabeli ligi (punkty i małe punkty na mecz) | **153** | 6 | 0 | +0 | +30 |
| 2 | **Ekspert** | zna siłę drużyn (z niewielkim błędem), Joker na najpewniejszy mecz | **152** | 5 | 0 | +10 | +20 |
| 3 | **KibicMotoru** | Motor zawsze wygrywa 54:36, reszta „na gospodarza” | **140** | 6 | 0 | +4 | +20 |
| 4 | **Poprawiacz** | poprawia typy kilka razy, czasem czyści i wpisuje od nowa | **131** | 4 | 0 | +4 | +20 |
| 5 | **Jokerowiec** | przekłada Jokera między meczami, próbuje przenieść zablokowanego | **119** | 4 | 0 | +4 | +10 |
| 6 | **Remisiarz** | przy wyrównanych parach typuje remis 45:45 | **112** | 5 | 0 | — | +10 |
| 7 | **Gospodarz** | zawsze 50:40 dla gospodarzy | **103** | 2 | 0 | +4 | +10 |
| 7 | **Podglądacz** | chce zerknąć na cudze typy przed blokadą (nie widzi nic) i typuje 46:44 | **103** | 2 | 0 | +4 | +10 |
| 9 | **Pan4644** | zawsze 46:44 dla gospodarzy | **91** | 2 | 0 | +0 | — |
| 10 | **Losowy** | losowy wynik z sumą 90 | **87** | 1 | 0 | +4 | +10 |
| 11 | **Spóźnialski** | dobry typer, ale typuje w ostatniej chwili — co trzeci typ po blokadzie | **81** | 2 | 0 | +4 | — |
| 12 | **Zapominalski** | pomija co trzeci mecz, raz podał typ SMS-em, wstrzymany na 2 kolejki | **80** | 4 | 0 | — | — |
| 13 | **Nowy** | dołącza po 5. kolejce, typy sezonowe już zamknięte | **79** | 3 | 0 | +4 | — |

🏆 **Mistrz Typera: Statystyk.** Admin zamknął sezon, mistrz dostał powiadomienie „Zostałeś Mistrzem Typera!”, zdrapał w swoim panelu kartę z niespodzianką („Złoty kask z autografami całej drużyny mistrza + 2 bilety na finał w przyszłym sezonie”), a admin widzi, że ją odebrał. Pozostali gracze widzą podium, ale nie treść nagrody — próba odkrycia jej cudzym linkiem kończy się odmową.

### Puchar Typerów

- **Ćwierćfinał** (R6): **Ekspert** 4:2 Spóźnialski · **KibicMotoru** 10:4 Gospodarz · **Poprawiacz** 8:4 Jokerowiec · **Statystyk** 7:2 Zapominalski
- **Półfinał** (R9): Ekspert 6:7 **Statystyk** · KibicMotoru 4:6 **Poprawiacz**
- **Finał** (R12): Statystyk 4:4 **Poprawiacz** (remis — mniejsza pomyłka) [71:49]

### Kolejka po kolejce

| Kolejka | Termin | Zwycięzca kolejki | Czołówka po kolejce |
|---|---|---|---|
| R1 | 9 kwi – 11 kwi | Ekspert, KibicMotoru (6) | Ekspert 6, KibicMotoru 6, Gospodarz 4 |
| R2 | 16 kwi – 18 kwi | Ekspert, KibicMotoru, Gospodarz, Jokerowiec, Pan4644, Podglądacz, Poprawiacz, Statystyk, Spóźnialski (8) | Ekspert 14, KibicMotoru 14, Gospodarz 12 |
| R3 | 23 kwi – 25 kwi | KibicMotoru, Gospodarz, Poprawiacz, Statystyk (7) | KibicMotoru 21, Ekspert 20, Gospodarz 19 |
| R4 | 30 kwi – 5 maj | Spóźnialski (10) | KibicMotoru 29, Ekspert 28, Poprawiacz 27 |
| R5 | 7 maj – 9 maj | Statystyk (8) | Ekspert 34, KibicMotoru 33, Poprawiacz 33 |
| R6 | 21 maj – 23 maj | KibicMotoru (10) | KibicMotoru 43, Poprawiacz 41, Statystyk 40 |
| R7 | 28 maj – 1 cze | Ekspert (14) | Ekspert 52, Poprawiacz 49, KibicMotoru 47 |
| R8 | 4 cze – 6 cze | Nowy (13) | Ekspert 58, Poprawiacz 56, KibicMotoru 55 |
| R9 | 11 cze – 13 cze | Remisiarz (10) | Ekspert 64, Poprawiacz 62, Statystyk 61 |
| R10 | 18 cze – 20 cze | KibicMotoru (13) | Ekspert 75, KibicMotoru 72, Poprawiacz 71 |
| R11 | 25 cze – 29 cze | Losowy (8) | Ekspert 81, Statystyk 78, KibicMotoru 76 |
| R12 | 30 lip – 5 sie | Ekspert, Statystyk, Poprawiacz, Jokerowiec, Spóźnialski, Zapominalski, Nowy (4) | Ekspert 85, Statystyk 82, KibicMotoru 78 |
| R13 | 6 sie – 8 sie | Ekspert (9) | Ekspert 94, Statystyk 88, KibicMotoru 85 |
| R14 | 20 sie – 22 sie | Jokerowiec, Zapominalski (12) | Ekspert 103, Statystyk 96, KibicMotoru 93 |
| R15 · Półfinały i play-down | 3 wrz – 9 wrz | Statystyk, KibicMotoru, Losowy (11) | Ekspert 111, Statystyk 107, KibicMotoru 104 |
| R16 · Półfinały i play-down (rewanże) | 12 wrz – 19 wrz | Ekspert, Jokerowiec (11) | Ekspert 122, Statystyk 115, KibicMotoru 112 |
| R17 · Finał, mecze o 3. i 7. miejsce | 17 wrz – 3 paź | Ekspert, Poprawiacz, Spóźnialski, Nowy (4) | Ekspert 128, Statystyk 119, KibicMotoru 116 |
| R18 · Finał, mecze o 3. i 7. miejsce (rewanże) | 26 wrz – 10 paź | Gospodarz (10) | Ekspert 132, Statystyk 123, KibicMotoru 120 |

### Dziennik sezonu

- 09.04, 14:59 — Poprawiacz czyści typ na Polonia Bydgoszcz – Unia Leszno (rezygnacja)
- 09.04, 18:39 — Spóźnialski wysyła typy sezonowe 40 min po starcie ligi — odrzucone
- 16.04, 21:50 — admin poprawia wynik ze scrapera Unia Leszno – Stal Gorzów: 54:63 → 54:36 (Suma 117 > 90 (15 biegów x 6 pkt) — niemożliwe.)
- 22.04, 22:00 — walkower: Stal Gorzów nie przyjeżdża do meczu Stal Gorzów – Motor Lublin — typy anulowane, Joker KibicaMotoru wraca
- 30.04, 12:00 — Unia Leszno – KS Toruń: Prognoza: ulewa — mecz przełożony, termin wkrótce — przed blokadą, typy nadal otwarte i ukryte
- 02.05, 18:00 — Unia Leszno – KS Toruń: nowy termin 05.05, 18:00
- 02.05, 19:20 — Zapominalski podaje typ 47:43 SMS-em przed meczem Motor Lublin – GKM Grudziądz — admin wpisuje go po blokadzie
- 04.05, 17:59 — Jokerowiec stawia Jokera na KS Toruń – Falubaz Zielona Góra
- 06.05, 17:59 — Jokerowiec przenosi Jokera na GKM Grudziądz – Sparta Wrocław
- 07.05, 18:30 — Jokerowiec próbuje przenieść Jokera z rozpoczętego meczu — odmowa: „Joker jest już wykorzystany w rozegranym meczu - nie można go przenieść.”
- 08.05, 11:30 — brak wyniku GKM Grudziądz – Sparta Wrocław w źródłach — admin wpisuje ręcznie 34:56
- 09.05, 23:05 — do gry dołącza Nowy (typy sezonowe już zamknięte)
- 09.05, 23:05 — Puchar Typerów — Ćwierćfinał (R6): Ekspert vs Spóźnialski, KibicMotoru vs Gospodarz, Poprawiacz vs Jokerowiec, Statystyk vs Zapominalski
- 21.05, 15:29 — Poprawiacz czyści typ z Jokerem (KS Toruń – Stal Gorzów) — Joker wraca do puli
- 23.05, 19:50 — admin poprawia wynik ze scrapera Polonia Bydgoszcz – GKM Grudziądz: 49:41 → 48:42 (Źródła podają różne wyniki: 49:41 / 48:42.)
- 23.05, 23:05 — Puchar Typerów — Półfinał (R9): Ekspert vs Statystyk, KibicMotoru vs Poprawiacz
- 28.05, 18:20 — Unia Leszno – Sparta Wrocław: Deszcz — mecz przełożony (tor nie nadaje się do jazdy) — po blokadzie, typy zamrożone (13)
- 29.05, 20:00 — Unia Leszno – Sparta Wrocław: nowy termin 01.06, 20:00 (typy zamrożone)
- 04.06, 17:30 — Motor Lublin – Falubaz Zielona Góra: nowy termin 06.06, 23:30
- 08.06, 19:15 — korekta wyniku Sparta Wrocław – KS Toruń po decyzji ligi → 44:43, punkty przeliczone
- 11.06, 18:00 — Stal Gorzów – Unia Leszno przerwany po 11 biegach (deszcz) przy stanie 37:29 — wynik zaliczony
- 13.06, 23:05 — Puchar Typerów — Finał (R12): Statystyk vs Poprawiacz
- 14.06, 17:59 — admin wstrzymuje konto Zapominalskiego (wpisowe)
- 18.06, 14:59 — Poprawiacz czyści typ na Motor Lublin – Stal Gorzów (rezygnacja)
- 25.06, 14:59 — Poprawiacz czyści typ na GKM Grudziądz – Motor Lublin (rezygnacja)
- 25.06, 18:20 — GKM Grudziądz – Motor Lublin: Deszcz — mecz przełożony (tor nie nadaje się do jazdy) — po blokadzie, typy zamrożone (11)
- 26.06, 20:00 — GKM Grudziądz – Motor Lublin: nowy termin 29.06, 20:00 (typy zamrożone)
- 26.07, 17:59 — Zapominalski znów aktywny
- 30.07, 20:30 — Sparta Wrocław – GKM Grudziądz przerwany po 7 biegach (26:16) — za mało biegów, powtórka
- 31.07, 00:30 — Sparta Wrocław – GKM Grudziądz: Przerwany po 7 biegach — powtórka — po blokadzie, typy zamrożone (12)
- 02.08, 20:30 — Sparta Wrocław – GKM Grudziądz: nowy termin 05.08, 20:30 (typy zamrożone)
- 09.08, 20:30 — protest: Unia Leszno – Falubaz Zielona Góra zweryfikowany jako walkower 0:40 — 12 graczy traci punkty za ten mecz
- 22.08, 23:05 — koniec rundy zasadniczej: półfinały Motor Lublin – GKM Grudziądz i Sparta Wrocław – KS Toruń, play-down Polonia Bydgoszcz – Unia Leszno i Stal Gorzów – Falubaz Zielona Góra
- 03.09, 18:00 — Unia Leszno – Polonia Bydgoszcz przerwany po 9 biegach (23:31) — za mało biegów, powtórka
- 03.09, 21:50 — admin poprawia wynik ze scrapera Falubaz Zielona Góra – Stal Gorzów: 31:23 → 47:43 (Uwaga: różni się od zatwierdzonego wyniku 47:43 (korekta po weryfikacji?).)
- 03.09, 22:00 — Unia Leszno – Polonia Bydgoszcz: Przerwany po 9 biegach — powtórka — po blokadzie, typy zamrożone (13)
- 06.09, 18:00 — Unia Leszno – Polonia Bydgoszcz: nowy termin 09.09, 18:00 (typy zamrożone)
- 19.09, 23:05 — finał: Motor Lublin – KS Toruń, o brąz: GKM Grudziądz – Sparta Wrocław, o 7. miejsce: Unia Leszno – Falubaz Zielona Góra
- 11.10, 23:05 — 🏆 Mistrz Polski: Motor Lublin (finał z KS Toruń), brąz: Sparta Wrocław, baraż: Unia Leszno, spadek: Falubaz Zielona Góra
- 11.10, 23:05 — admin zamyka sezon: Rozliczono 10 graczy (przyznano 140 pkt). Mistrz Typera: Statystyk (powiadomienia: 7).
- 12.10, 07:05 — 🎁 Statystyk zdrapuje kartę: „Złoty kask z autografami całej drużyny mistrza + 2 bilety na finał w przyszłym sezonie”

## 2. Co sprawdzała symulacja

| | Niezmiennik | Sprawdzeń | Błędy |
|---|---|---|---|
| I0 | Prawdziwy terminarz sezonu wgrany w panelu: 56 meczów, godziny uzupełnione, Złoty Kask w każdej kolejce | 16 | ✅ 0 |
| I1 | Suma punktów w rankingu = punkty za mecze + typy sezonowe | 294 | ✅ 0 |
| I2 | Kolejność i miejsca w rankingu według regulaminu (punkty → dokładne → różnica, ex aequo tylko przy pełnym remisie) | 836 | ✅ 0 |
| I3 | Punkty każdego typu zgodne z niezależnym przeliczeniem (5/3/2/0, Złoty Kask, Joker) | 11 377 | ✅ 0 |
| I4 | Joker: najwyżej jeden aktywny na gracza, przenoszenie zgodne z regulaminem, wraca po walkowerze | 564 | ✅ 0 |
| I5 | Blokada: typ po blokadzie odrzucony, wcześniejszy typ nietknięty; zapisane dokładnie to, co gracz wysłał | 25 163 | ✅ 0 |
| I6 | Cudze typy ukryte przed blokadą (strona główna), jawne po blokadzie | 138 | ✅ 0 |
| I7 | Tabela ligi zgodna z niezależnym przeliczeniem (2/1/0, bonus za dwumecz, kolejność według art. 704, bez fazy finałowej) | 345 | ✅ 0 |
| I8 | Przełożenie przed blokadą = typy otwarte, po blokadzie = zamrożone | 11 | ✅ 0 |
| I9 | Walkower: typy anulowane (także po rozliczeniu), mecz liczy się do tabeli | 278 | ✅ 0 |
| I10 | Zwycięzca kolejki = najwięcej punktów w kolejce (remis = kilku), ostateczny po całej kolejce | 486 | ✅ 0 |
| I11 | Puchar: zwycięzca według punktów w kolejce, potem dokładnych, mniejszej łącznej pomyłki, rozstawienia | 111 | ✅ 0 |
| I12 | Przypomnienia push: tylko do graczy bez typu, każdy mecz raz | 242 | ✅ 0 |
| I13 | Wyniki ze scrapera trafiają do meczu dopiero po zatwierdzeniu i są zgodne z oficjalnym wynikiem; mecz w trakcie jest ignorowany | 8965 | ✅ 0 |
| I14 | Typy sezonowe: zakryte do startu, jawne potem, +10 pkt za każde trafienie po zamknięciu sezonu | 298 | ✅ 0 |
| I15 | Mistrz Typera i niespodzianka: tylko po zamknięciu sezonu, tylko dla zwycięzcy, nagroda tajna dla innych | 30 | ✅ 0 |
| I16 | Faza finałowa z kreatora: właściwe pary, rundy i gospodarze | 9 | ✅ 0 |

### Błędy, które symulacja znalazła (już naprawione)

Pierwsze uruchomienie pokazało 9 wyników wpisanych niezgodnie z oficjalnym protokołem (niezmiennik I13) i powtarzający się w dzienniku ten sam błędny wynik do zatwierdzenia. Po naprawie wszystkie niezmienniki przechodzą:

1. **„Zatwierdź wszystkie bez uwag” zatwierdzało też wyniki z ostrzeżeniem** (np. „źródła podają różne wyniki”) — wpisywał się błędny wynik z pierwszego portalu. Teraz ten przycisk bierze tylko wyniki bez żadnych uwag; resztę admin zatwierdza pojedynczo.
2. **W play-off scraper przypisywał nowemu meczowi stary wynik z rundy zasadniczej** — portal z tabelą całego sezonu ma oba mecze tych samych drużyn. Teraz wiersz z wynikiem znanym z innego meczu tej pary jest pomijany.
3. **Poprawiony przez admina odczyt wracał przy każdym pobraniu** (literówka portalu wracała jako nowy wynik do zatwierdzenia przez dwa tygodnie). Teraz zapamiętujemy, co odczytano ze źródła, i ten sam błędny odczyt już nie wraca.
4. Drobne: powiadomienia push skracały nazwy drużyn inaczej niż strona („Deweloperska Toruń”) — teraz jedna reguła dla serwera i przeglądarki.
5. **Zasady pucharu**: Monte Carlo pokazało, że dogrywka „dokładne trafienia → wyżej rozstawiony” oddaje rozstawieniu co trzeci pojedynek (jedna kolejka to tylko 4 mecze). Dodany krok „mniejsza łączna pomyłka” (suma różnic między typami a wynikami, mecz bez typu = 90) — regulamin na stronie zaktualizowany.

Znane ograniczenie (bezpieczne): gdy mecz play-off kończy się **dokładnie takim samym wynikiem** jak mecz tych drużyn z rundy zasadniczej, scraper uzna wiersz za stary i nie zaproponuje wyniku — admin wpisze go ręcznie (Pulpit pokazuje mecz jako „bez wyniku”). Lepiej przeoczyć wynik niż wpisać zły.

## 3. Monte Carlo zasad — 2000 sezonów

Te same style typowania, te same zasady punktacji co w aplikacji (5/3/2/0, Złoty Kask +1, Joker ×2, typy sezonowe po 10 pkt), ale tysiące różnych sezonów. Odpowiada na pytanie, czy zasady nagradzają umiejętność, i jak często regulamin musi rozstrzygać remisy.

| Typer | Tytuł | Podium | Puchar | Śr. pkt | Śr. miejsce | 🎯 / sezon | Pkt / typ | Joker | Kask | Sezonowe | Wygrywa z Ekspertem |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Ekspert** | 31% | 79% | 20% | 138 | 2,5 | 5,2 | 1,74 | +2,2 | +1,4 | +16,0 | — |
| **Poprawiacz** | 24% | 71% | 23% | 136 | 2,8 | 5,1 | 1,71 | +2,1 | +1,3 | +16,0 | 42% |
| **Statystyk** | 15% | 51% | 22% | 131 | 3,6 | 4,7 | 1,67 | +2,2 | +1,2 | +13,8 | 33% |
| **Jokerowiec** | 13% | 37% | 12% | 127 | 4,3 | 4,7 | 1,65 | +2,2 | +1,3 | +11,5 | 23% |
| **KibicMotoru** | 11% | 35% | 10% | 126 | 4,3 | 4,1 | 1,62 | +2,3 | +1,1 | +12,7 | 25% |
| **Podglądacz** | 2.3% | 17% | 3.1% | 120 | 5,4 | 3,6 | 1,49 | +2,0 | +0,7 | +15,0 | 10% |
| **Gospodarz** | 1.8% | 5.3% | 2.6% | 109 | 7,4 | 3,8 | 1,48 | +0,3 | +0,8 | +5,1 | 6.2% |
| **Pan4644** | 0.6% | 3.1% | 3.8% | 108 | 7,5 | 3,6 | 1,49 | +2,0 | +0,7 | +3,7 | 4.3% |
| **Remisiarz** | 0.5% | 2.9% | 3.4% | 103 | 8,2 | 5,0 | 1,37 | +0,0 | +1,3 | +7,0 | 3.0% |
| **Spóźnialski** | 0.0% | 0.7% | 0.4% | 96 | 9,4 | 3,5 | 1,69 | +1,9 | +1,0 | +12,7 | 0.9% |
| **Zapominalski** | 0.0% | 0.0% | 0.1% | 79 | 11,6 | 2,7 | 1,72 | +0,0 | +0,6 | +0,0 | 0.0% |
| **Nowy** | 0.0% | 0.0% | 0.0% | 77 | 11,8 | 3,0 | 1,54 | +2,1 | +0,8 | +0,0 | 0.0% |
| **Losowy** | 0.0% | 0.0% | 0.0% | 77 | 11,8 | 2,6 | 1,05 | +1,0 | +0,6 | +3,7 | 0.0% |

**Remisy i rozstrzygnięcia**

- Mistrz ma średnio 146 pkt i 7,5 pkt przewagi nad drugim miejscem.
- Równe punkty na szczycie: 5.5% sezonów — rozstrzygają dokładne trafienia (4.3%), potem trafienia różnicy (0.0%). Dwóch mistrzów ex aequo: 1.3%.
- Zwycięzca kolejki ex aequo (kilku z tym samym wynikiem): 33% kolejek.
- Puchar Typerów: 68% pojedynków rozstrzygają punkty, 0.2% — dokładne trafienia, 28% — mniejsza łączna pomyłka, 4.6% — rozstawienie (gracze z identycznymi typami).

**Ile znaczą premie (ten sam sezon, inne zasady)**

- Bez typów sezonowych mistrz byłby inny w 37% sezonów; przy 5 pkt zamiast 10 — w 18%.
- Bez Jokera — inny mistrz w 4.0% sezonów; bez Złotego Kasku — w 6.7%.

**Kategoria „zwycięzca + różnica” (3 pkt) w żużlu prawie nie istnieje**

W piłce nożnej „trafiona różnica” zdarza się często, ale w żużlu typ i wynik prawie zawsze mają sumę 90 — a przy tej samej sumie ta sama różnica oznacza ten sam wynik. Dlatego przy obecnych zasadach typy rozkładają się tak: dokładny 6.1%, **różnica 0.0%**, zwycięzca 60%, pudło 34%. 3 pkt wpadają tylko przy meczach z upadkami (suma 89) albo typie z inną sumą niż 90.

Nowe ustawienie sezonu **„Tolerancja różnicy”** (Sezon → Zasady, domyślnie 0 — czyli bez zmian) pozwala to naprawić. Przy **±4 pkt** (różnica typu najwyżej o 4 od różnicy meczu, czyli wynik gospodarzy ±2): dokładny 6.1%, **różnica 20%**, zwycięzca 41%, pudło 34%. Mistrz zmieniłby się w 27% sezonów, a tytuły Eksperta: 31% → 37% — „bycie blisko” zaczyna się opłacać, umiejętność waży trochę więcej.

**Wnioski**

- **Wygrywa umiejętność.** Trzej typerzy „z głową” (Ekspert, Poprawiacz, Statystyk) zdobywają razem 71% tytułów; najczęściej Ekspert (31%), Ekspert jest na podium w 79% sezonów. Losowy typer: 0.0% tytułów, średnio 77 pkt — przypadek nie wygrywa sezonu.
- **Szczęście też gra rolę**: nawet Ekspert wygrywa tylko co 3. sezon, a mistrz ma średnio 7,5 pkt przewagi — kilka dobrych typów w końcówce zmienia kolejność.
- **„Zawsze 46:44 dla gospodarzy”** daje więcej niż losowanie (108 vs 77 pkt), ale do Eksperta brakuje ~30 pkt (tytuł: 0.6%).
- **Typowanie remisów się nie opłaca** (Remisiarz: 1,37 pkt na typ wobec 1,74 Eksperta) — remis zdarza się w ok. 5% meczów.
- **Regularność jest ważniejsza niż geniusz**: Spóźnialski typuje prawie jak Ekspert (1,69 pkt na typ), ale traci co trzeci typ przez blokadę — średnio 96 pkt. Zapominalski (1,72 pkt na typ, ale co trzeci mecz bez typu) — 79 pkt. Przypomnienia push mają sens.
- **Typy sezonowe (do 30 pkt) zmieniają mistrza w 37% sezonów.** To dużo — sezon wygrywa się w dużej mierze w marcu, przy wyborze mistrza, brązu i spadkowicza. Jeśli grupa uważa, że to za dużo: Sezon → Zasady → „Typ sezonowy (każdy)” = 5 pkt zmniejsza ich wpływ do 18% (zmiana przelicza sezon).
- **Joker i Złoty Kask są przyprawą, nie loterią**: zmieniają mistrza w 4.0% i 6.7% sezonów.
- **Rekomendacja do decyzji grupy: tolerancja różnicy ±4.** Bez niej środkowy próg punktacji (3 pkt) jest martwy. To jedno pole w panelu, punkty sezonu przeliczą się same.
- **Remisy w rankingu**: regulamin rozstrzyga 4.3% sezonów (dokładne trafienia, różnica), ex aequo zostaje w 1.3% — wtedy jest dwóch mistrzów i obaj dostają niespodziankę.
- **Puchar Typerów**: jedna kolejka to tylko 4 mecze, więc remisy są częste. Pierwsza wersja dogrywki (dokładne → rozstawienie) oddawała co trzeci pojedynek rozstawieniu; po dodaniu „mniejszej łącznej pomyłki” rozstawienie decyduje w 4.6% pojedynków — prawie tylko wtedy, gdy obaj typowali identycznie.

---

Uruchomienie: `npm run symulacja` (opcje: `--seed 7` inny sezon, `--mc 5000` więcej sezonów Monte Carlo, `--serve` — po symulacji serwer zostaje na http://localhost:3000 i można obejrzeć zakończony sezon, podium i niespodziankę mistrza w przeglądarce).
