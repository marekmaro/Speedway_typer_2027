# Raport z testów — Żużlowy Typer 3

Stan na 31 grudnia 2026 (przygotowanie do sezonu 2027). Wszystkie testy przechodzą: **264 automatyczne +
62 w przeglądarce** + **symulacja całego sezonu** na prawdziwym terminarzu 2027 (17 niezmienników, ok. 49 tys.
sprawdzeń, 0 błędów, także przy trzech różnych losowaniach) i Monte Carlo zasad (2000 sezonów) — szczegóły
w [SYMULACJA.md](SYMULACJA.md).

| Pakiet | Plik | Liczba | Uruchomienie |
|---|---|---|---|
| Punktacja, regulamin, tabela, statystyki, parser scrapera | `test/scoring.test.js` | 67 | `npm test` |
| API (blokady, joker, admin) | `test/api.test.js` | 46 | `npm test` |
| Scenariusze z życia typera (cała aplikacja) | `test/scenarios.test.js` | 102 | `npm test` |
| Sezon od zera: format, import terminarza, faza finałowa, gotowość, dziennik, eksport | `test/season.test.js` | 55 | `npm test` |
| Przeglądarka: strona (Start, zakładki, zasady), panel gracza, PWA, panel admina, Mistrz Typera, nowy sezon w panelu | `test/e2e.test.js` | 63 | `npm run test:e2e` |
| Cały sezon przez API + Monte Carlo zasad | `scripts/symulacja.js` | 17 niezmienników | `npm run symulacja` |

Testy automatyczne przechodzą także przy serwerze w strefach UTC, America/New_York i Asia/Tokyo oraz z zegarem
przestawionym na lipiec 2027, marzec 2028 i listopad 2031 — kod nie zależy od roku.

## Co jest sprawdzone

**Typowanie:** zapis przed blokadą i odrzucenie po niej (stary typ zostaje), blokada 1 min co do sekund,
błędne wartości (puste, ułamki, tekst, ujemne, > 75), usuwanie typu przez wyczyszczenie pól, typ na mecz
z innego sezonu, ukrywanie cudzych typów przed blokadą (strona, profil, H2H) i ich odsłonięcie po blokadzie,
wstrzymany gracz, zły/stary link, gracz spoza sezonu, typy sezonowe (tylko drużyny z sezonu, zamykanie).

**Joker:** postawienie, przeniesienie, rezygnacja; zmiana wyniku nie zdejmuje jokera; zablokowany joker nie
przechodzi; joker nie trafi na mecz zablokowany / przełożony / anulowany; joker wymaga typu; dwa jokery
w jednym zapisie; joker z walkowera wraca, a po cofnięciu walkowera znów działa; dwa telefony naraz; dwa jokery ze starej
bazy; tajność przed blokadą; typ wpisany przez admina; naprawa duplikatów; Joker × Złoty Kask = 12 pkt.

**Deszcz i sytuacje żużlowe:** przełożenie przed i po blokadzie (zamrożenie), „termin nieznany” przed
i po blokadzie, odmrożenie przez admina, walkower i jego cofnięcie, wyczyszczenie wyniku walkowera,
mecz odwołany i przywrócony, mecz przerwany po 11 biegach, Złoty Kask przyznany po wyniku, kolizja kolejek,
korekty tabeli.

**Wyniki i scraper:** zakres wyników, wyniki kolejki (zmienione / bez zmian / błędne), scraper pomija mecze
w trakcie, draft nie wpisuje wyniku, aktualizacja draftu, ręczny wynik odrzuca draft, korekta zatwierdzonego
wyniku, blokery (suma > 90) i świadome „force”, „zatwierdź wszystkie”, awaria jednego z kilku źródeł,
usuwanie draftów z meczem, automatyczne zatwierdzanie (dwa zgodne odczyty, uwagi, mecz bez godziny, cofnięcie).

**Godziny ze strony ligi:** uzupełnienie, pierwszeństwo ręcznej zmiany, nowy termin ligi, mecz po blokadzie, nietypowa
strona, częstotliwość, brak powiadomień, wklejona lista bez numerów kolejek.

**Kalendarz i grupa:** format iCalendar (sprawdzony też niezależnym parserem: 56 wydarzeń bez błędów), przypomnienia liczone
od blokady, mecz bez godziny / przełożony / rozegrany, iPhone i Android w przeglądarce, podsumowanie grupy dopiero po blokadzie.

**Gracze, sezony, system:** dodawanie i walidacja, reset linku, zmiana pseudonimu z przeniesieniem typów,
pucharu i subskrypcji, usuwanie z sezonu / całkowite, typ wpisany przez admina; nowy sezon, pusty sezon,
generator terminarza w czasie polskim (także przy zmianie czasu), import JSON, dodawanie meczu, zmiana
punktacji z przeliczeniem, blokada 0 min, zamknięcie i otwarcie sezonu; przypomnienia push (tylko
potrzebujący, bez powtórek), push z punktami (raz), usuwanie martwych subskrypcji, alert o awarii scrapera
(raz dziennie); kopia zapasowa → przywrócenie, cron z sekretem, limit prób logowania, manifest PWA,
wersjonowanie plików, świeża instalacja i migracja z v1, konfiguracja buildu na Render.

**Regulamin = działanie aplikacji:** każde zdanie regulaminu na stronie ma test: przykład punktacji, remis
w rankingu (dokładne → różnica → ex aequo), zwycięzca kolejki ostateczny po całej kolejce, puchar liczony
na bieżąco (korekta wyniku zmienia drabinkę), remis w pucharze (dokładne → mniejsza pomyłka → rozstawienie),
trzy różne drużyny w typach sezonowych (gracz, admin, wyniki sezonu), czas przypomnień, tolerancja różnicy.

**Koniec sezonu i Mistrz Typera:** brak mistrza w trakcie sezonu, niespodzianka niewidoczna na stronie
i dla innych graczy, push do mistrza i do reszty (raz, także po ponownym zamknięciu), podium i medale
(bez medalu za 0 pkt), odkrycie tylko przez mistrza (zapisane dla admina), dwóch mistrzów ex aequo,
ponowne otwarcie sezonu chowa mistrza, galeria mistrzów; w przeglądarce: baner z konfetti, zdrapka,
„Odkryj od razu”, dyplom do pobrania, baner wygranej kolejki, blokada powtórzonej drużyny w typach
sezonowych, osiągnięcia w profilu.

**Nowy sezon (każdy rok):** rok i drużyny podpowiedziane, dziedziczenie punktacji, źródeł i aliasów, liczba kolejek
i rundy finałowe z liczby drużyn (8, 10 i mniejsze ligi), każdy plik `data/terminarz-<rok>.json` sprawdzony jako
pełna runda zasadnicza, import tekstu / arkusza / JSON z podglądem, ponowny import bez utraty typów i bez cofania
przełożonych meczów, godziny „do potwierdzenia”, edycja całej kolejki, Złoty Kask, zmiana sponsora drużyny,
półfinały i play-down z tabeli, finały z dwumeczów, lista kontrolna, ogłoszenie, eksport CSV, dziennik zmian.

**Tabela według regulaminu:** kolejność przy równych punktach (mecze bezpośrednie → małe punkty w nich → wszystkie
małe punkty), bonus bez walkowerów, faza finałowa poza tabelą, mecz przerwany: 8 biegów w rundzie zasadniczej,
12 w fazie finałowej.

**Symulacja ligi:** 13 typerów przez cały sezon (typy jak z telefonu, spóźnione po blokadzie, poprawiane,
czyszczone, Joker przenoszony i zablokowany, typ SMS-em wpisany przez admina, wstrzymane konto), deszcz
przed i po blokadzie, termin nieznany, mecz przerwany po 11 i po 7 biegach (w play-downie po 9 — powtórka), walkower i walkower po
proteście, korekta wyniku, scraper na dwóch portalach (literówka, różne wyniki, awaria, opóźnienie, wynik
na żywo), puchar, faza finałowa z kreatora, zamknięcie sezonu z niespodzianką. Po każdej kolejce niezależne przeliczenie.

**W przeglądarce (telefon Pixel 5 i ekran 1280 px):** brak błędów JS i poziomego przewijania na wszystkich
stronach i widokach admina, nawigacja i „wstecz”, profil z wykresami i podpowiedziami, autozapis
i autoprzeskok pól, joker, blokada w trakcie oglądania, dwa telefony jednego gracza, brak sieci i powrót,
zegar telefonu przestawiony o 5 min, panel offline z service workera, pełne ścieżki admina (zatwierdzanie,
wyniki, potwierdzenia, typ za gracza, przełożenia, walkower, gracze, sezon, puchar, kopia, wygasła sesja).

## Znalezione i naprawione błędy

| # | Błąd | Skutek | Naprawa |
|---|---|---|---|
| 1 | `npm ci` przy `NODE_ENV=production` pomijało Tailwinda | **pierwszy deploy na Render by się nie udał** | `npm ci --include=dev` w `render.yaml` |
| 2 | Hasło admina przyjmowane też w nagłówku `x-admin-password` | zgadywanie hasła bez limitu prób | furtka usunięta |
| 3 | Limit logowania liczony z podrabialnego `X-Forwarded-For` | obejście limitu prób | limit po `req.ip` |
| 4 | Autozapis odświeżał karty z serwera | wpisana liczba **znikała** po pauzie | niezapisane wartości przeżywają odświeżenie |
| 5 | Zapis wysyłał wszystkie widoczne mecze | stary ekran na drugim telefonie nadpisywał nowsze typy | wysyłane są tylko zmienione mecze |
| 6 | Zapis po blokadzie pokazywał „Zapisane” | gracz myślał, że typ wszedł | ostrzeżenie i stan „część niezapisana” |
| 7 | Brak ponowienia zapisu bez sieci | typ ginął w tramwaju bez zasięgu | ponowienie po powrocie sieci |
| 8 | Odliczanie z zegara telefonu | zła godzina w telefonie = blokada za wcześnie/za późno | synchronizacja z zegarem serwera |
| 9 | „Termin nieznany” przed blokadą blokował się ze starą datą | typy jawne, a potem niesłusznie zamrożone | stara data nie blokuje, brak zamrożenia |
| 10 | Generator terminarza w strefie serwera | na Render (UTC) mecze o 2 h za późno | godziny zawsze w czasie polskim |
| 11 | Po deployu stary CSS w cache PWA | „rozjechana” aplikacja u graczy | automatyczna wersja plików |
| 12 | Zmiana kolejki na zajętą | surowy błąd bazy | czytelny komunikat |
| 13 | Zastąpienie terminarza / usunięcie kolejek | osierocone wyniki ze scrapera | drafty usuwane razem z meczami |
| 14 | Wyczyszczenie wyniku walkowera | mecz zostawał „walkowerem” bez wyniku | walkower zdejmowany |
| 15 | Joker na mecz bez typu | dotychczasowy joker znikał | ostrzeżenie, joker zostaje |
| 16 | Świeża instalacja | sezon z blokadą 24 h i rokiem 2026 | bieżący rok, blokada 1 min |
| 17 | Gracz spoza sezonu | pozycja „7/6” | „–” do pierwszego typu |
| 18 | Panel admina: komunikat przed odświeżeniem danych | wpisywane pole mogło zostać nadpisane | komunikat po odświeżeniu + pasek postępu |
| 19 | Panel admina: pseudonim z apostrofem | psuł przyciski (onclick) | obsługa zdarzeń bez danych w kodzie |
| 20 | Domyślne sloty generatora (bez podanych godzin) | mecze w poniedziałek i środę | piątek i niedziela |
| 21 | Równe punkty w rankingu — brak reguły | kolejność „przypadkowa”, regulamin milczał | dokładne → różnica, ex aequo tylko przy pełnym remisie |
| 22 | Puchar liczony tylko przyciskiem „Przelicz” | po korekcie wyniku drabinka pokazywała stare punkty | wynik pucharu liczony na bieżąco z typów |
| 23 | Remis w pucharze nieopisany | nie wiadomo, kto przechodzi dalej | dokładne → mniejsza łączna pomyłka → wyżej rozstawiony |
| 24 | Typy sezonowe: ta sama drużyna jako mistrz i brąz | „pewne” punkty wbrew regulaminowi | odrzucane (gracz, admin i wyniki sezonu) |
| 25 | „Zatwierdź wszystkie bez uwag” brało też wyniki z ostrzeżeniem *(symulacja)* | **wpisywał się błędny wynik**, gdy źródła się różniły | tylko wyniki bez blokad i ostrzeżeń |
| 26 | Play-off: wiersz z wynikiem z rundy zasadniczej *(symulacja)* | **stary wynik przypisany nowemu meczowi** | wiersz ze znanym wynikiem tej pary pomijany |
| 27 | Poprawiony odczyt scrapera wracał *(symulacja)* | ta sama literówka do zatwierdzenia co godzinę przez 2 tygodnie | zapamiętany odczyt ze źródła |
| 28 | Push skracał nazwy inaczej niż strona *(symulacja)* | „Deweloperska Toruń” | wspólna reguła, test pilnuje zgodności |
| 29 | „Ex aequo z X” przy równych punktach, choć X jest wyżej przez dokładne | mylący napis w panelu gracza | „tyle samo punktów — wyżej przez dokładne” |
| 30 | Kategoria 3 pkt w żużlu prawie nie występuje *(Monte Carlo)* | środkowy próg punktacji martwy (0% typów) | opcjonalna tolerancja różnicy (domyślnie bez zmian) |
| 31 | Tabela przy równych punktach patrzyła tylko na małe punkty | kolejność inna niż w tabeli ligi (a od niej zależą pary fazy finałowej) | kolejność z art. 704: najpierw mecze bezpośrednie |
| 32 | Bonus za dwumecz dostawała też drużyna, która oddała walkower | 1 pkt za dużo w tabeli | bonus nieprzyznany |
| 33 | Mecz fazy finałowej uznawany za ważny od 8 biegów | wynik do powtórki mógł zostać zatwierdzony | w fazie finałowej próg 12 biegów (72 pkt) |
| 34 | Faza finałowa wpisana na stałe: rundy 15–20, dawny układ | bez play-downu, przy innej liczbie drużyn zła granica tabeli | układ z liczby drużyn, nazwy i początek do zmiany w panelu |
| 35 | Przełożenie inauguracji po blokadzie | typy sezonowe otwierały się ponownie, choć były już jawne | blokada z pierwotnego terminu |
| 36 | „Ustaw aktywny” przy archiwalnym sezonie | sezon przestawał być zakończony, znikał mistrz | zakończenie zostaje, otwiera je tylko osobny przycisk |
| 37 | Przywracanie kopii w trybie „zastąp” | uszkodzony plik mógł zostawić pustą bazę | sprawdzenie pliku i wycofanie zmian po błędzie |
| 38 | Usunięcie gracza zostawiało jego pary pucharowe, naprawa jokerów nie przeliczała punktów | „duch” w drabince, stare punkty w rankingu | sprzątanie i przeliczenie |
| 39 | Logo drużyn dobierane po pełnej nazwie ze sponsorem | po zmianie sponsora znikało | dopasowanie po mieście |
| 40 | Nazwa drużyny z kropką („Sp. z o.o.”) przy ustawionych innych nazwach dla scrapera *(prawdziwe MongoDB)* | błąd zapisu, a zmiana nazwy zatrzymywała się w połowie | kropka obsłużona, sezon sprawdzany przed zmianą meczów |
| 41 | Oficjalna strona ligi podaje tylko skróty drużyn *(prawdziwa strona)* | scraper nie znajdował na niej żadnego wyniku | rozpoznawanie skrótów po mieście, pomijanie sumy dwumeczu |
| 42 | Stara baza ma rundy finałowe 15–20, a nowy sezon dostawał układ 15–18 *(stary typer na prawdziwej bazie)* | złe nazwy rund, a finały liczone do tabeli ligi | układ dobierany po tym, co jest w bazie |
| 43 | Ręcznie wpisane wyniki pucharu ze starej bazy były liczone od nowa | 13:9 zmieniało się w 13:4 | wyniki ze starej bazy zostają |
| 44 | Gracze ze starej bazy bez pola „aktywny” i bez sezonu | brak przypomnień o typach, „0 graczy” na liście kontrolnej | pola uzupełniane przy starcie |
| 45 | Zdublowane typy ze starej bazy po cichu blokowały indeks unikalny | możliwe kolejne duplikaty | ostrzeżenie na liście kontrolnej, indeks powstaje po naprawie |
| 46 | Oba półfinały i oba play-downy w pliku 2027 miały ten sam termin | zły dzień jednego z meczów | osobne terminy: 3.09 i 5.09, rewanże według strony ligi |
| 47 | Sezonowi 2026 można było nadać nazwę „…2027” *(działająca strona)* | dwa sezony o tej samej nazwie na liście | nazwa z innym rokiem jest odrzucana z podpowiedzią |
| 48 | `VAPID_SUBJECT` z samym e-mailem *(działająca strona)* | powiadomienia wyłączone | „mailto:” dopisywane automatycznie |
| 49 | Pusty sezon miał znacznik „trwa”, a rozegrany „przygotowanie” *(działająca strona)* | mylący nagłówek | znacznik wynika z meczów i wyników |
| 50 | Sezon 2027 założony przed zmianą źródła nie miał żadnego źródła wyników *(działająca strona)* | wyniki nie pobrałyby się same | bez wskazanego źródła używana jest strona ligi |
| 51 | Zapis z dwóch telefonów w tej samej chwili | gracz mógł mieć dwa Jokery | zapisy jednego gracza wykonują się po kolei |
| 52 | Poprawka wyniku na drugim telefonie, na którym Joker był jeszcze w starym miejscu | Joker wracał na stary mecz | telefon wysyła Jokera tylko, gdy gracz go ruszył |
| 53 | Ranking i profil pokazywały „🃏 0” od razu po postawieniu Jokera | zdradzał taktykę przed blokadą | widać go dopiero po blokadzie, do wyniku jako „w grze” |
| 54 | Zapis dowolnego typu zdejmował Jokera z meczu z walkowerem | po cofnięciu walkowera Joker przepadał | zostaje, dopóki gracz nie postawi go gdzie indziej |
| 55 | Dwa Jokery ze starej bazy | gracz mógł przenieść już wykorzystanego i zyskać drugie podwojenie | liczy się wykorzystany, nadmiarowy znika |
| 56 | „Napraw duplikaty” zostawiał Jokera ostatnio zmienionego | mógł zabrać punkty z naprawdę wykorzystanego | zostaje najwcześniejszy wykorzystany |
| 57 | Admin wpisywał typ za gracza | przeniesienie Jokera z rozegranego meczu bez śladu; Joker na meczu anulowanym; typ na mecz z innego sezonu | odpowiedź i dziennik mówią, skąd Joker zniknął; błędne przypadki odrzucone |
| 58 | Mnożnik Jokera 0 w ustawieniach | trafiony mecz z Jokerem dawał 0 pkt | najmniej 1 |
| 59 | Wklejony terminarz bez numerów kolejek (np. SportoweFakty) | istniejące mecze dostawały złe kolejki | dopasowanie po drużynach i dacie, kolejka bez zmian |
| 60 | Gracz wypisany ze wszystkich sezonów wracał po każdym starcie serwera *(działająca strona)* | po aktualizacji w sezonie znów byli wszyscy | start serwera nie rusza składu; sezon dostają tylko konta z wersji 1, które nie mają tego pola |
| 61 | Zapis typów z otwartego telefonu dopisywał wypisanego gracza do sezonu | gracz wracał bez wiedzy admina | o składzie decyduje admin; gracz widzi „Nie grasz w sezonie…” i ma zablokowane pola |
| 62 | Sezon bez żadnego gracza pokazywał w rankingu wszystkich, a „Przepisz graczy” brało wszystkie aktywne konta | wypisani wracali na listę | pusty skład = pusty ranking; nowy sezon przejmuje skład poprzedniego, a archiwum bez składu odtwarza się z typów |

Błędy 25–28 znalazła symulacja całego sezonu (przy pierwszym uruchomieniu 9 wyników wpisanych niezgodnie
z oficjalnym protokołem), a 23 i 30 — Monte Carlo zasad. Każda poprawka ma test, który bez niej nie przechodzi. Błąd nr 1 odtworzyłem dodatkowo prawdziwym
`npm ci` z `NODE_ENV=production` (build kończył się `tailwindcss: not found`), a nr 4 — w przeglądarce
przed poprawką (wpisana cyfra rzeczywiście znikała).

## Czego nie da się tu sprawdzić

- **Scraper na prawdziwych portalach** — sieć środowiska testowego blokuje strony sportowe. Parser
  działa na przykładowym HTML; po wdrożeniu sprawdź go w *Sezon → Wyniki auto → Pobierz teraz*.
- **Kalendarz na prawdziwym iPhonie i Androidzie** — sprawdzony jest plik i przyciski, nie sama aplikacja kalendarza.
- **Dostarczenie powiadomień push na telefon** — testowana jest logika wysyłki (atrapa), nie serwery
  Google/Apple. Po wdrożeniu: *System → Powiadamiaj ten telefon → Wyślij test*.
- **Twoja baza na Atlasie.** Testy z repozytorium używają atrapy bazy w pamięci. Jednorazowo cały sezon z symulacji
  (ok. 49 tys. sprawdzeń) oraz migracja starych danych, import terminarza, zmiana nazwy drużyny, kopia
  i przywracanie przeszły też na prawdziwym MongoDB 7. Przed wdrożeniem i tak pobierz kopię
  (*System → Pobierz kopię*) i obejrzyj pierwszy start w logach Render.
