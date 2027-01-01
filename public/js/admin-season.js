/* ------------------------------------------------------------------
   Panel administratora, sekcja "Sezon" i narzędzia niezależne od roku:
   przygotowanie (lista kontrolna) · terminarz (gotowy / wklejony / wygenerowany) · faza finałowa ·
   zasady i drużyny · tabela · wyniki automatyczne · sezony · zakończenie
   oraz terminy całej kolejki, ogłoszenia, eksport i dziennik zmian.
   Ładowany po admin.js: korzysta z jego stanu (S), funkcji act()/api()/extra() i dopisuje ACTIONS.
------------------------------------------------------------------- */

const SUBS = {
    start: ['Przygotowanie', sezonStart], terminarz: ['Terminarz', sezonTerminarz], final: ['Faza finałowa', sezonFinal],
    zasady: ['Zasady', sezonZasady], tabela: ['Tabela', sezonTabela], auto: ['Wyniki auto', sezonAuto],
    sezony: ['Sezony', sezonSezony], koniec: ['Zakończenie', sezonKoniec]
};

function renderSezon(info) {
    if (!SUBS[S.sub]) S.sub = 'start';
    const seg = Object.entries(SUBS).map(([k, [name]]) => `<a href="#sezon/${k}" class="shrink-0 rounded-lg px-3 min-h-[36px] text-sm font-bold whitespace-nowrap inline-flex items-center ${S.sub === k ? 'bg-surface text-ink shadow-card' : 'text-muted'}" aria-current="${S.sub === k}">${name}</a>`).join('');
    // aktywna zakładka ma być widoczna także na telefonie, gdzie pasek się przewija
    setTimeout(() => { const a = document.querySelector('#season-tabs [aria-current="true"]'); if (a) a.parentElement.scrollLeft = a.offsetLeft - 40; }, 0);
    return `<nav class="seg mb-4" id="season-tabs" aria-label="Sekcje sezonu">${seg}</nav>${info ? SUBS[S.sub][1](info) : ''}`;
}

const firstFinalRound = () => { const i = seasonInfo(); return i && i.format ? i.format.firstFinal : 15; };
const DEFAULT_HOUR = day => ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay()) ? '16:00' : '18:00');

/* ---------------- PRZYGOTOWANIE ---------------- */

const CHECK = {
    todo: { icon: '⛔', cls: 'chip-bad', text: 'do zrobienia' }, warn: { icon: '⚠️', cls: 'chip-warn', text: 'sprawdź' },
    info: { icon: 'ℹ️', cls: 'chip-muted', text: 'informacja' }, ok: { icon: '✅', cls: 'chip-ok', text: 'gotowe' }
};

function checkItem(i) {
    const c = CHECK[i.state];
    return `<li><a href="#${i.go}" class="flex items-start gap-3 py-3 px-1 hover:bg-raised rounded-lg" data-check="${i.id}" data-state="${i.state}">
        <span aria-hidden="true" class="text-lg leading-6">${c.icon}</span>
        <span class="min-w-0 flex-1"><span class="block font-bold text-sm"><span class="sr-only">${c.text}: </span>${esc(i.title)}</span>
            ${i.detail ? `<span class="block text-xs text-muted">${esc(i.detail)}</span>` : ''}</span>
        <span class="text-muted" aria-hidden="true">›</span></a></li>`;
}

function sezonStart() {
    const r = S.readiness;
    if (!r) return '<div class="card card-pad text-sm text-muted">Nie udało się pobrać listy kontrolnej — odśwież dane.</div>';
    const by = st => r.items.filter(i => i.state === st);
    const open = [...by('todo'), ...by('warn'), ...by('info')];
    const done = by('ok');
    const total = done.length + by('todo').length + by('warn').length;
    const pct = total ? Math.round(done.length / total * 100) : 100;
    const days = r.startsAt ? Math.ceil((new Date(r.startsAt).getTime() - T.now()) / (24 * HOUR)) : null;
    return `
    <section class="card card-pad mb-4">
        <div class="flex flex-wrap items-center gap-2">
            <h2 class="section-title flex-1">Sezon ${S.season}: ${r.todo ? `do zrobienia ${r.todo}` : r.warn ? 'prawie gotowe' : 'wszystko gotowe'}</h2>
            ${days !== null && !r.started ? `<span class="chip-brand">start za ${days} ${days === 1 ? 'dzień' : 'dni'} · ${T.fmtDate(r.startsAt)}</span>` : r.started ? '<span class="chip-ok">sezon trwa</span>' : ''}
        </div>
        <div class="h-2 rounded-full bg-raised border border-line overflow-hidden mt-3" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Gotowość sezonu">
            <div class="h-full ${r.todo ? 'bg-warn' : 'bg-ok'}" style="width:${pct}%"></div></div>
        <p class="text-xs text-muted mt-2">Lista sprawdza dane tego sezonu — działa tak samo co roku. Kliknij punkt, żeby przejść do miejsca, w którym się go załatwia.</p>
        ${open.length ? `<ul class="divide-y divide-line mt-2">${open.map(checkItem).join('')}</ul>` : ''}
        ${done.length ? `<details class="mt-3" ${open.length ? '' : 'open'}><summary class="text-sm font-bold cursor-pointer">Gotowe (${done.length})</summary><ul class="divide-y divide-line mt-1">${done.map(checkItem).join('')}</ul></details>` : ''}
    </section>
    <section class="card card-pad">
        <h2 class="section-title mb-2">Kolejność na nowy sezon</h2>
        <ol class="list-decimal pl-5 space-y-1 text-sm text-muted">
            <li><a class="font-bold text-brand" href="#sezon/koniec">Zakończ stary sezon</a> — rozlicz typy sezonowe i ogłoś mistrza.</li>
            <li><a class="font-bold text-brand" href="#sezon/sezony">Utwórz nowy sezon</a> — punktacja, źródła wyników i gracze przejdą ze starego.</li>
            <li><a class="font-bold text-brand" href="#sezon/terminarz">Wczytaj terminarz</a> — gotowy, wklejony ze strony ligi albo wygenerowany.</li>
            <li>Wybierz Złote Kaski, aktywuj sezon i wyślij graczom ich linki.</li>
            <li>W trakcie: uzupełniaj <a class="font-bold text-brand" href="#mecze">terminy kolejek</a>, a po rundzie zasadniczej dodaj <a class="font-bold text-brand" href="#sezon/final">fazę finałową</a>.</li>
        </ol>
    </section>`;
}

/** Skrót listy kontrolnej na Pulpicie: tylko, gdy coś naprawdę czeka. */
function readinessCard() {
    const r = S.readiness;
    if (!r || S.data.season.isFinished || !(r.todo || (!r.started && r.warn))) return '';
    const items = [...r.items.filter(i => i.state === 'todo'), ...(r.started ? [] : r.items.filter(i => i.state === 'warn'))];
    return `
    <section class="todo-card border-l-gold">
        <div class="flex flex-wrap items-center gap-2 mb-1">
            <h2 class="section-title flex-1">🏁 ${r.started ? 'Sezon wymaga uwagi' : `Przygotowanie sezonu ${S.season}`} <span class="text-muted">(${items.length})</span></h2>
            <a href="#sezon/start" class="btn-ghost btn-sm">Cała lista</a>
        </div>
        <ul class="divide-y divide-line">${items.slice(0, 4).map(checkItem).join('')}</ul>
    </section>`;
}

/* ---------------- TERMINARZ ---------------- */

function sezonTerminarz(info) {
    const ms = S.data.matches;
    const presets = extra('schedule-presets');
    const preset = Array.isArray(presets) ? presets.find(p => p.year === S.season) : null;
    const tbc = ms.filter(m => m.timeTbc && !T.hasResult(m)).length;
    const teams = info.teams || [];
    const days = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
    const slots = [[4, '18:00'], [4, '20:30'], [6, '16:00'], [6, '19:15']];
    const kask = rounds().filter(r => !ms.some(m => m.round === r && m.isMatchOfTheRound)).length;
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Terminarz ${S.season}</h2>
        <p class="text-sm text-muted">${ms.length ? `${ms.length} ${plural(ms.length, 'mecz', 'mecze', 'meczów')} w ${rounds().length} kolejkach${tbc ? ` · godziny do potwierdzenia: ${tbc}` : ''}` : 'Jeszcze pusty.'}</p>
        ${preset && ms.length >= preset.matches ? `<p class="text-xs text-muted mt-2">Terminarz jest pełny. Możesz go <button data-act="import-preview" data-preset="${preset.year}" class="font-bold text-brand underline">porównać z gotowym plikiem</button> — przełożone mecze i typy zostaną bez zmian.</p>` : preset ? `<div class="mt-3 rounded-2xl border border-gold/40 bg-gold/5 p-3">
            <div class="font-bold text-sm">📅 Gotowy terminarz: ${esc(preset.label)}</div>
            <p class="text-xs text-muted mt-0.5">${preset.matches} meczów, ${preset.rounds} kolejek. ${esc(preset.note || '')}</p>
            <p class="text-xs text-muted">Źródło: ${esc(preset.source || '')}</p>
            <button data-act="import-preview" data-preset="${preset.year}" class="btn-gold btn-sm mt-2">Zobacz i wczytaj</button></div>` : ''}
        ${ms.length && info ? `<label class="option-row mt-3"><span class="min-w-0"><span class="block text-sm font-bold">🕒 Godziny same ze strony ligi</span>
                <span class="block text-xs text-muted">Raz dziennie (przed meczem co 3 godziny) sprawdzam ekstraliga.pl i poprawiam terminy. Bez powiadomień — zmiany widać w dzienniku. Twoja ręczna zmiana zostaje, dopóki liga nie poda nowego terminu.</span>
                <span class="block text-xs text-muted mt-1">${S.jobs && S.jobs.league ? `Ostatnio ${relTime(S.jobs.league.createdAt)}: ${esc(S.jobs.league.summary || '')}` : 'Jeszcze nie sprawdzałem.'}</span></span>
            <input type="checkbox" class="switch shrink-0" data-change="season-switch" data-key="leagueSync" aria-label="Godziny same ze strony ligi" ${info.leagueSync !== false ? 'checked' : ''}></label>
        <button data-act="league-now" class="btn-ghost btn-sm mt-2">Sprawdź godziny teraz</button>` : ''}
        <div class="mt-3 flex flex-wrap items-center gap-2 text-sm"><span class="flex-1 min-w-[12rem]">🌐 ${ms.length ? 'Doszły nowe mecze albo chcesz porównać całość? Pobiorę terminarz z ekstraliga.pl i pokażę, co się zmieniło.' : 'Możesz też pobrać terminarz prosto ze strony ligi (ekstraliga.pl).'}</span>
            <button data-act="import-league" class="btn-primary btn-sm">Sprawdź na stronie ligi</button></div>
        ${ms.length && kask ? `<div class="mt-3 flex flex-wrap items-center gap-2 text-sm"><span class="flex-1 min-w-[12rem]">⭐ Kolejki bez Złotego Kasku: <strong>${kask}</strong></span>
            <button data-act="kask-fill" data-mode="hit" class="btn-ghost btn-sm">Wybierz mecze czołówki</button>
            <button data-act="kask-fill" data-mode="random" class="btn-ghost btn-sm">Losuj</button></div>` : ''}
    </section>

    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Wklej terminarz</h2>
        <p class="text-sm text-muted mb-3">Skopiuj go ze strony ligi, klubu albo z arkusza. Rozpoznaję kolejki, daty i drużyny po mieście, więc nazwy sponsorów nie przeszkadzają. Najpierw zobaczysz podgląd.</p>
        ${teams.length < 2 ? `<label class="label" for="imp-teams">Drużyny sezonu (jedna na linię)</label>
            <textarea id="imp-teams" rows="8" class="input py-2 font-mono text-xs mb-3" placeholder="Motor Lublin&#10;Sparta Wrocław"></textarea>` : ''}
        <label class="label" for="imp-text">Terminarz</label>
        <textarea id="imp-text" rows="8" class="input py-2 font-mono text-xs" placeholder="1. kolejka&#10;9 kwietnia&#10;18:00 Motor Lublin – Sparta Wrocław&#10;20:30 Unia Leszno – Stal Gorzów">${esc(S.importText || '')}</textarea>
        <button data-act="import-preview" class="btn-primary mt-3">Pokaż podgląd</button>
        <details class="mt-3 text-sm text-muted"><summary class="cursor-pointer font-bold text-ink">Jakie formaty działają?</summary>
            <ul class="list-disc pl-5 mt-2 space-y-1">
                <li>Cała strona ligi (ekstraliga.pl → Terminarz i wyniki): zaznacz wszystko, skopiuj i wklej. Rozpoznaję skróty drużyn.</li>
                <li>Nagłówek „1. kolejka” lub „Runda 1”, data w nagłówku albo przy meczu: 9 kwietnia, 09.04, 2027-04-09.</li>
                <li>Arkusz: kolejka; data; godzina; gospodarz; gość — rozdzielone średnikiem, przecinkiem lub tabulatorem.</li>
                <li>Bez godziny mecz dostaje godzinę domyślną i dopisek „do potwierdzenia”. Gwiazdka ⭐ lub * = Złoty Kask.</li>
                <li>Ponowne wklejenie poprawia terminy. Typy graczy zostają, a mecze z wynikiem i po blokadzie się nie zmieniają.</li>
            </ul></details>
    </section>

    <details class="card group">
        <summary class="card-pad cursor-pointer list-none flex items-center justify-between"><span class="section-title">🛠️ Wygeneruj kolejki</span><span class="text-muted group-open:rotate-180 transition">▾</span></summary>
        <div class="px-4 pb-4">
            <p class="text-sm text-muted mb-3">Gdy liga nie podała jeszcze terminarza: każdy z każdym, mecz i rewanż (8 drużyn = 14 kolejek po 4 mecze). Godziny w czasie polskim.</p>
            <label class="label" for="gen-teams">Drużyny (jedna na linię)</label>
            <textarea id="gen-teams" rows="8" class="input py-2 font-mono text-xs mb-2">${esc(seasonTeams().join('\n'))}</textarea>
            <div class="grid grid-cols-2 gap-2">
                <div><label class="label" for="gen-start">Poniedziałek 1. kolejki</label><input type="date" id="gen-start" class="input" value="${firstMonday(S.season)}"></div>
                <div><label class="label" for="gen-skip">Wolny tydzień po kolejkach</label><input id="gen-skip" class="input" placeholder="np. 3,6,11"></div>
            </div>
            <span class="label mt-2">Mecze w kolejce</span>
            <div class="grid sm:grid-cols-2 gap-2">${slots.map(([d, t], i) => `<div class="flex gap-2">
                <select class="input" data-slot-day="${i}" aria-label="Dzień meczu ${i + 1}">${days.map((x, di) => `<option value="${di}" ${di === d ? 'selected' : ''}>${x}</option>`).join('')}</select>
                <input type="time" class="input w-32" data-slot-time="${i}" value="${t}" aria-label="Godzina meczu ${i + 1}"></div>`).join('')}</div>
            <div class="flex flex-wrap gap-2 mt-3">
                <button data-act="schedule-preview" class="btn-ghost btn-sm">👁️ Podgląd</button>
                <button data-act="schedule-save" data-replace="0" class="btn-primary btn-sm">Zapisz terminarz</button>
                <button data-act="schedule-save" data-replace="1" class="btn-danger btn-sm">Zastąp istniejący (usuwa typy!)</button>
            </div>
            <pre id="gen-preview" class="mt-3 bg-night text-ok text-[11px] p-3 rounded-xl max-h-64 overflow-auto hidden"></pre>
        </div>
    </details>`;
}

/** Pierwszy poniedziałek kwietnia - wtedy zwykle rusza liga. */
function firstMonday(year) {
    const d = new Date(Date.UTC(year, 3, 1));
    d.setUTCDate(1 + (8 - d.getUTCDay()) % 7);
    return d.toISOString().slice(0, 10);
}

/** Podgląd importu: co rozpoznano, czego nie, i dopiero potem zapis. */
function openImportPreview(out, payload) {
    const s = out.summary;
    const problems = out.problems || [];
    const audit = [
        s.missing && s.teams.length >= Math.max(4, seasonTeams().length) ? `Brakuje ${s.missing} ${plural(s.missing, 'pary', 'par', 'par')} do pełnej rundy zasadniczej — w porządku, jeśli wklejasz tylko część.` : '',
        s.doubled ? `Powtórzone pary: ${s.doubled}.` : '',
        s.clashes.length ? `Drużyna dwa razy w jednej kolejce: ${s.clashes.slice(0, 4).map(c => `${c.team} (R${c.round})`).join(', ')}.` : '',
        out.autoRounds ? 'W tekście nie było numerów kolejek — nadałem je po kolei. Sprawdź podział.' : ''
    ].filter(Boolean);
    const existing = S.data.matches.length;
    const changes = s.added + s.changed;
    const mark = m => (!existing || !m.status || m.status === 'same' ? '' : m.status === 'new' ? '<span class="chip-ok">nowy</span>'
        : m.status === 'locked' ? '<span class="chip-muted" title="Typy są już jawne — ten mecz zmienisz tylko ręcznie">🔒 bez zmian</span>'
        : '<span class="chip-gold">zmiana</span>');
    const touched = m => m.status === 'new' || m.status === 'changed';
    const list = ms => [...new Set(ms.map(m => m.round))].map(r => `<h3 class="eyebrow mt-3 mb-1">Kolejka ${r}</h3><ul class="divide-y divide-line">${ms.filter(m => m.round === r).map(m => `
            <li class="flex items-center gap-2 py-1.5 text-sm"><span class="w-28 shrink-0 text-xs text-muted">${T.fmtDay(m.matchDate)}<br>${m.timeTbc ? 'godz. do potw.' : T.fmtTime(m.matchDate)}</span>
                <span class="min-w-0 flex-1 font-bold">${m.isMatchOfTheRound ? '⭐ ' : ''}${esc(short(m.homeTeam))} – ${esc(short(m.awayTeam))}${m.note ? ` <span class="font-normal text-xs text-muted">${esc(m.note)}</span>` : ''}${m.status === 'changed' ? `<span class="block font-normal text-xs text-muted">było: ${T.fmtDay(m.was.matchDate)}, ${m.was.timeTbc ? 'godz. do potw.' : T.fmtTime(m.was.matchDate)}</span>` : ''}</span>${mark(m)}</li>`).join('')}</ul>`).join('');
    openSheet({
        title: `Podgląd: ${s.matches} ${plural(s.matches, 'mecz', 'mecze', 'meczów')}`,
        subtitle: `${s.rounds} ${plural(s.rounds, 'kolejka', 'kolejki', 'kolejek')} · ${s.teams.length} drużyn${s.tbc ? ` · bez godziny: ${s.tbc}` : ''}`,
        body: `
        ${problems.length ? `<div class="mb-3 rounded-xl border border-bad/40 bg-bad/5 p-3 text-sm"><strong class="text-bad">Pominięte linie (${problems.length})</strong>
            <ul class="mt-1 space-y-1">${problems.slice(0, 12).map(p => `<li>${p.text ? `<span class="font-mono text-xs">${esc(p.text)}</span><br>` : ''}<span class="text-xs text-muted">${esc(p.reason)}</span></li>`).join('')}</ul></div>` : ''}
        ${audit.length ? `<div class="mb-3 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn">${audit.map(a => `<p>${esc(a)}</p>`).join('')}</div>` : ''}
        ${existing ? `<p class="mb-3 text-sm font-bold ${changes ? 'text-warn' : 'text-ok'}" id="imp-changes">${changes ? `Do zapisania: ${[s.added ? `nowe mecze: ${s.added}` : '', s.changed ? `zmienione: ${s.changed}` : ''].filter(Boolean).join(', ')}. Reszta bez zmian.` : '✓ Wszystko się zgadza — nie ma nic do zapisania.'}</p>` : ''}
        ${out.source ? `<p class="text-xs text-muted mb-3 break-all">Źródło: ${esc(out.source)}</p>` : ''}
        ${out.info ? `<p class="text-xs text-muted mb-3">${esc(out.info)}</p>` : ''}
        ${changes && existing ? `${list(out.matches.filter(touched))}<details class="mt-4"><summary class="cursor-pointer font-bold text-sm">Cała lista (${s.matches})</summary>${list(out.matches)}</details>` : list(out.matches)}
        ${existing ? `<label class="option-row mt-3"><span><span class="font-bold">Usuń mecze, których nie ma na tej liście</span><span class="hint block">Tylko runda zasadnicza i tylko mecze bez wyniku. Znikną razem z typami.</span></span><input type="checkbox" class="switch" id="imp-remove"></label>` : ''}`,
        foot: `<button data-act="close-sheet" class="btn-ghost flex-1">Anuluj</button><button data-act="import-save" class="btn-primary flex-1">${existing ? `Zapisz${changes ? ` zmiany (${changes})` : ''}` : `Zapisz ${s.matches} ${plural(s.matches, 'mecz', 'mecze', 'meczów')}`}</button>`
    });
    sheet.payload = payload;
}

/* ---------------- TERMINY KOLEJKI ---------------- */

/** Liga podaje godziny całymi kolejkami, więc edycja też jest dla całej kolejki naraz. */
function openRoundEditor(round) {
    const ms = S.data.matches.filter(m => m.round === round).sort(sortByDate);
    const row = m => {
        const done = T.hasResult(m);
        const locked = !done && T.isLocked(m, lockMin());
        return `<div class="py-3" data-rm="${m._id}">
            <div class="flex items-center gap-2"><strong class="min-w-0 flex-1 text-sm truncate">${esc(label(m))}</strong>
                ${done ? '<span class="chip-muted">zakończony</span>' : locked ? '<span class="chip-bad">🔒 typy jawne</span>' : ''}</div>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 mt-1.5">
                <input type="datetime-local" class="input !w-auto flex-1 min-w-[12rem]" data-rm-date value="${toLocalInput(m.matchDate)}" data-orig="${toLocalInput(m.matchDate)}" aria-label="Termin: ${esc(label(m))}" ${done ? 'disabled' : ''}>
                <label class="flex items-center gap-2 text-xs font-bold"><input type="checkbox" class="w-5 h-5" data-rm-tbc ${m.timeTbc ? 'checked' : ''} ${done ? 'disabled' : ''}>godz. do potw.</label>
                <label class="flex items-center gap-2 text-xs font-bold text-gold"><input type="checkbox" class="w-5 h-5" data-rm-kask ${m.isMatchOfTheRound ? 'checked' : ''}>⭐ Kask</label>
            </div></div>`;
    };
    openSheet({
        title: `Terminy: ${esc(T.roundName(round, S.data.season.stageNames))}`,
        subtitle: 'Czas polski. To poprawka terminarza — przełożony mecz oznacz w „Edytuj” na jego karcie.',
        body: `<div class="divide-y divide-line">${ms.map(row).join('')}</div>`,
        foot: '<button data-act="close-sheet" class="btn-ghost flex-1">Anuluj</button><button data-act="round-save" class="btn-primary flex-1">Zapisz kolejkę</button>'
    });
}

/* ---------------- FAZA FINAŁOWA ---------------- */

function sezonFinal(info) {
    const stage = S.playStage || (S.data.matches.some(m => m.round >= firstFinalRound()) ? 'second' : 'first');
    const plan = extra(`playoff-plan?stage=${stage}`);
    const tab = (k, name) => `<button data-act="play-stage" data-stage="${k}" aria-current="${stage === k}">${name}</button>`;
    const head = `<div class="seg mb-4">${tab('first', 'Półfinały i play-down')}${tab('second', 'Finały i mecze o miejsca')}</div>`;
    if (!plan) return head + skeleton;
    if (plan.error) return `${head}<div class="card card-pad text-bad font-bold">${esc(plan.error)}</div>`;
    const names = plan.rounds.map(r => T.roundName(r, info.stageNames));
    const opts = sel => `<option value="">— wybierz —</option>${plan.teams.map(t => `<option value="${esc(t)}" ${t === sel ? 'selected' : ''}>${esc(short(t))}</option>`).join('')}`;
    const pos = t => { const row = plan.table.find(x => x.name === t); return row ? row.position : ''; };
    const tie = (t, i) => `
        <div class="rounded-2xl border border-line p-3" data-tie="${t.kind}">
            <div class="flex items-center gap-2 mb-2"><span class="eyebrow flex-1">${esc(t.label)}${t.home ? ` · ${pos(t.home)}. z ${pos(t.away)}. drużyną tabeli` : ''}</span>
                <button data-act="tie-swap" class="btn-ghost btn-sm" aria-label="Zamień gospodarza pierwszego meczu">⇄ zamień</button>
                <button data-act="tie-remove" class="btn-ghost btn-sm !px-2.5" aria-label="Usuń parę">✕</button></div>
            <div class="grid sm:grid-cols-2 gap-2">
                <div><label class="label" for="tie-h${i}">Gospodarz 1. meczu</label><select id="tie-h${i}" class="input" data-tie-home>${opts(t.home)}</select></div>
                <div><label class="label" for="tie-a${i}">Gospodarz rewanżu</label><select id="tie-a${i}" class="input" data-tie-away>${opts(t.away)}</select></div>
                ${[0, 1].map(l => `<div><label class="label" for="tie-d${i}${l}">${l ? 'Rewanż' : 'Pierwszy mecz'}</label>
                    <input type="datetime-local" id="tie-d${i}${l}" class="input" data-tie-leg="${l}" value="${t.dates[l]}T${DEFAULT_HOUR(t.dates[l])}">
                    <label class="flex items-center gap-2 text-xs font-bold mt-1.5"><input type="checkbox" class="w-5 h-5" data-tie-tbc="${l}" checked>godz. do potwierdzenia</label></div>`).join('')}
            </div>
        </div>`;
    return `${head}
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">${esc(names[0])}</h2>
        <p class="text-sm text-muted">Rundy ${plan.rounds[0]} i ${plan.rounds[1]}. Pary i terminy to propozycja z tabeli — ${stage === 'first' ? 'lider grupy może wybrać rywala, więc przed zapisem popraw je według komunikatu ligi.' : 'zwycięzcy i przegrani dwumeczów trafiają do właściwych par.'} Rewanż jest u wyżej sklasyfikowanej drużyny.</p>
        ${plan.warnings.length ? `<div class="mt-3 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn">${plan.warnings.map(w => `<p>⚠️ ${esc(w)}</p>`).join('')}</div>` : ''}
        ${plan.exists ? `<p class="mt-3 text-sm font-bold text-ok">✓ W tych rundach jest już ${plan.exists} ${plural(plan.exists, 'mecz', 'mecze', 'meczów')}. <a class="text-brand" href="#mecze/${plan.rounds[0]}">Zobacz</a></p>` : ''}
        ${plan.datesNote ? `<p class="mt-3 text-xs text-muted">${esc(plan.datesNote)}</p>` : ''}
        <div class="space-y-3 mt-4" id="ties">${plan.ties.length ? plan.ties.map(tie).join('') : '<p class="text-sm text-muted">Nie ma jeszcze par do zaproponowania.</p>'}</div>
        ${plan.ties.length ? '<button data-act="ties-save" class="btn-primary mt-4">Dodaj mecze do terminarza</button>' : ''}
    </section>
    <p class="text-xs text-muted">Mecze fazy finałowej nie liczą się do tabeli ligi, a typuje się je normalnie. Baraż dodasz ręcznie: Mecze → „+ Mecz”.</p>`;
}

/* ---------------- ZASADY ---------------- */

function sezonZasady(info) {
    const sc = info.scoring;
    const presets = [[1, '1 min'], [15, '15 min'], [60, '1 h'], [1440, '24 h']];
    const field = (id, key, text) => `<div><label class="label" for="${id}">${text}</label><input type="number" id="${id}" data-score="${key}" class="input" min="0" value="${sc[key]}"></div>`;
    const names = Object.entries(info.stageNames || {}).map(([r, n]) => [Number(r), n]).sort((a, b) => a[0] - b[0]);
    const teams = info.teams || [];
    const regular = S.data.matches.length;
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Nazwa sezonu</h2>
        <div class="flex flex-wrap gap-2 mt-2"><input id="set-label" class="input flex-1 min-w-[12rem]" maxlength="60" value="${esc(info.label || '')}" aria-label="Nazwa sezonu">
            <button data-act="save-label" class="btn-primary">Zapisz nazwę</button></div>
    </section>
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Blokada typów</h2>
        <p class="text-sm text-muted mb-3">Ile minut przed pierwszym biegiem zamyka się typowanie. Zmiana nie rusza już wpisanych typów.</p>
        <div class="flex flex-wrap items-center gap-2">
            <input type="number" id="set-lock" class="input w-28" min="0" value="${info.lockMinutes}" aria-label="Minuty przed startem">
            <span class="text-sm text-muted">min przed startem</span>
            ${presets.map(([v, t]) => `<button data-act="lock-preset" data-v="${v}" class="btn-ghost btn-sm">${t}</button>`).join('')}
        </div>
        <button data-act="save-lock" class="btn-primary mt-3">Zapisz blokadę</button>
    </section>
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Punktacja</h2>
        <p class="text-sm text-muted mb-3">Po zapisaniu cały sezon zostanie przeliczony.</p>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            ${field('set-exact', 'exact', 'Dokładny wynik')}${field('set-diff', 'diff', 'Zwycięzca + różnica')}${field('set-winner', 'winner', 'Zwycięzca')}
            ${field('set-motr', 'motrBonus', 'Bonus Złoty Kask')}${field('set-joker', 'jokerMultiplier', 'Mnożnik Jokera')}${field('set-lt', 'longTermEach', 'Typ sezonowy (każdy)')}
            ${field('set-tol', 'diffTolerance', 'Tolerancja różnicy (± pkt)')}
        </div>
        <p class="text-xs text-muted mt-2">💡 <strong>Tolerancja różnicy</strong>: w żużlu suma to prawie zawsze 90, więc przy 0 „trafiona różnica” = dokładny wynik i ${sc.diff} pkt prawie się nie zdarzają.
            Przy 4: różnica typu najwyżej o 4 od różnicy meczu (np. 48:42 przy 46:44) daje ${sc.diff} pkt — wg symulacji ok. 20% typów. Szczegóły w SYMULACJA.md.</p>
        <button data-act="save-scoring" class="btn-primary mt-3">Zapisz i przelicz</button>
    </section>
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Faza finałowa: nazwy rund</h2>
        <p class="text-sm text-muted mb-3">Rundy z nazwą nie liczą się do tabeli ligi. Przy ${teams.length || 8} drużynach runda zasadnicza ma ${info.format.expectedRegular} kolejek, więc faza finałowa zaczyna się od rundy ${info.format.expectedRegular + 1}.</p>
        <div class="flex items-center gap-2 mb-3"><label class="text-sm font-bold" for="stage-first">Pierwsza runda</label>
            <input type="number" id="stage-first" class="input w-24" min="1" max="99" value="${names.length ? names[0][0] : info.format.expectedRegular + 1}"></div>
        <div class="space-y-2" id="stage-list">${(names.length ? names : [[0, '']]).map(([, n]) => stageRow(n)).join('')}</div>
        <div class="flex flex-wrap gap-2 mt-3">
            <button data-act="stage-add" class="btn-ghost btn-sm">+ Runda</button>
            <button data-act="stage-save" class="btn-primary btn-sm">Zapisz nazwy rund</button>
        </div>
    </section>
    <section class="card card-pad">
        <h2 class="section-title mb-1">Drużyny</h2>
        ${regular ? `<p class="text-sm text-muted mb-3">Klub zmienił sponsora? Popraw nazwę — mecze, typy, wyniki i korekty przejdą razem z nią.</p>
            <div class="space-y-2">${teams.map(t => `<div class="flex items-center gap-2" data-team="${esc(t)}">${T.logoHtml(t)}<input class="input flex-1 min-w-0" maxlength="60" value="${esc(t)}" aria-label="Nazwa: ${esc(t)}">
                <button data-act="team-rename" class="btn-ghost btn-sm !min-h-[44px]">Zmień</button></div>`).join('')}</div>`
        : `<p class="text-sm text-muted mb-3">Jedna na linię. Po wczytaniu terminarza lista uzupełni się sama.</p>
            <textarea id="set-teams" rows="8" class="input py-2 font-mono text-xs" aria-label="Drużyny sezonu">${esc(teams.join('\n'))}</textarea>
            <button data-act="save-teams" class="btn-primary btn-sm mt-2">Zapisz drużyny</button>`}
    </section>`;
}

const stageRow = name => `<div class="flex items-center gap-2" data-stage-row><input class="input flex-1 min-w-0" maxlength="60" value="${esc(name)}" placeholder="np. Półfinały" aria-label="Nazwa rundy">
    <button data-act="stage-remove" class="btn-ghost btn-sm !min-h-[44px]" aria-label="Usuń rundę">✕</button></div>`;

/* ---------------- TABELA I WYNIKI AUTOMATYCZNE ---------------- */

function sezonTabela(info) {
    if (!info) return '';
    const teams = seasonTeams();
    const rows = (info.standingsAdjustments || []);
    const row = (a = {}) => `<div class="grid grid-cols-[1fr_5rem_auto] sm:grid-cols-[1fr_5rem_1.2fr_auto] gap-2 items-end" data-adj>
        <div><label class="label">Drużyna</label><select class="input" data-adj-team>${teams.map(t => `<option value="${esc(t)}" ${a.team === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
        <div><label class="label">Punkty</label><input type="number" class="input" data-adj-points value="${a.points ?? ''}" placeholder="-2"></div>
        <div class="col-span-2 sm:col-span-1 order-last sm:order-none"><label class="label">Powód</label><input class="input" data-adj-reason value="${esc(a.reason || '')}" placeholder="np. walkower R5, decyzja GKSŻ"></div>
        <button data-act="adj-remove" class="btn-ghost btn-sm !min-h-[44px]" aria-label="Usuń korektę">✕</button>
    </div>`;
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Korekty tabeli ligi</h2>
        <p class="text-sm text-muted mb-3">Punkty dodane lub odjęte ręcznie (walkower z ujemnymi punktami, decyzja przy zielonym stoliku). Gracze widzą korektę z powodem pod tabelą. Punkt bonusowy za dwumecz liczy się sam.</p>
        <div class="space-y-3" id="adj-list">${rows.map(row).join('')}</div>
        <div class="flex flex-wrap gap-2 mt-3">
            <button data-act="adj-add" class="btn-ghost btn-sm">+ Dodaj korektę</button>
            <button data-act="adj-save" class="btn-primary btn-sm">Zapisz korekty</button>
        </div>
        <template id="adj-template">${row()}</template>
    </section>
    <section class="card overflow-hidden">
        <h2 class="section-title px-4 pt-4 pb-2">Podgląd tabeli</h2>
        <table class="w-full text-sm"><tbody>${S.data.standings.map((t, i) => `<tr class="border-t border-line">
            <td class="pl-4 py-2 w-8 text-muted font-bold">${i + 1}</td><td class="py-2">${esc(short(t.name))}</td>
            <td class="py-2 text-xs text-muted text-right">${t.matches} m · bonus ${t.bonus}${t.adjustment ? ` · korekta ${t.adjustment > 0 ? '+' : ''}${t.adjustment}` : ''}</td>
            <td class="pr-4 py-2 text-right font-black w-12">${t.points}</td></tr>`).join('')}</tbody></table>
    </section>`;
}

function sezonAuto(info) {
    if (!info) return '';
    const env = S.jobs ? S.jobs.scraper.envUrls : [];
    const league = S.jobs ? S.jobs.scraper.leagueUrl : '';
    const runs = S.jobs ? S.jobs.runs.filter(r => r.job === 'scrape').slice(0, 6) : [];
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Zatwierdzanie wyników</h2>
        <label class="option-row"><span class="min-w-0"><span class="block text-sm font-bold">🤖 Zatwierdzaj pewne wyniki automatycznie</span>
                <span class="block text-xs text-muted">Pewny = dwa kolejne pobrania dały ten sam wynik i żadne nie ma uwag. Gracze od razu dostają punkty i powiadomienie. Każdy taki wynik cofniesz na Pulpicie jednym przyciskiem.</span></span>
            <input type="checkbox" class="switch shrink-0" data-change="season-switch" data-key="autoApprove" aria-label="Zatwierdzaj pewne wyniki automatycznie" ${info.autoApprove ? 'checked' : ''}></label>
    </section>
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Źródła wyników</h2>
        <p class="text-sm text-muted mb-3">Puste pole = oficjalna strona ligi, nic nie musisz wpisywać. Możesz podać inne strony (jedna na linię). Sprawdzam je po meczach i tworzę wyniki do zatwierdzenia na Pulpicie. Jeśli w adresie jest rok, wpisz zamiast niego <code class="font-mono font-bold">{rok}</code> — źródło będzie działać w każdym sezonie.</p>
        <textarea id="auto-urls" rows="3" class="input py-2 font-mono text-xs" placeholder="${esc(league)}">${esc(info.scraperUrls.join('\n'))}</textarea>
        ${league && !info.scraperUrls.includes(league) ? `<button data-act="league-source" data-url="${esc(league)}" class="btn-ghost btn-sm mt-2">+ Oficjalna strona ligi</button>` : ''}
        <p class="text-xs text-muted mt-1">${env.length ? `Gdy puste, używane są źródła z SCRAPER_URLS: ${env.map(esc).join(', ')}` : `Teraz: ${info.scraperUrls.length ? 'adresy powyżej' : esc(league.replace('{rok}', S.season))}`}</p>
    </section>
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-1">Inne nazwy drużyn</h2>
        <p class="text-sm text-muted mb-3">Scraper rozpoznaje drużyny po mieście i przydomku. Jeśli portal używa innej nazwy (np. „Apator” dla Torunia), dopisz ją tutaj — po przecinku.</p>
        <div class="space-y-2">${seasonTeams().map(t => `<div class="grid sm:grid-cols-[14rem_1fr] gap-1 sm:gap-2 sm:items-center">
            <label class="text-sm font-bold" for="alias-${esc(t)}">${esc(t)}</label>
            <input id="alias-${esc(t)}" class="input" data-alias="${esc(t)}" value="${esc((info.teamAliases[t] || []).join(', '))}" placeholder="np. ${esc(short(t))}">
        </div>`).join('')}</div>
    </section>
    <div class="flex flex-wrap gap-2 mb-4">
        <button data-act="save-auto" class="btn-primary">Zapisz źródła i nazwy</button>
        <button data-act="scrape-now" class="btn-ghost">🔄 Pobierz wyniki teraz</button>
    </div>
    <section class="card card-pad">
        <h2 class="section-title mb-2">Ostatnie pobrania</h2>
        ${runs.length ? `<ul class="divide-y divide-line text-sm">${runs.map(jobItem).join('')}</ul>` : '<p class="text-sm text-muted">Jeszcze nic nie pobrano.</p>'}
    </section>`;
}

/* ---------------- SEZONY ---------------- */

function sezonSezony() {
    const t = extra('season/template');
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-3">Sezony w bazie</h2>
        <div class="space-y-2">${S.seasons.map(s => `
            <div class="rounded-xl border ${s.year === S.season ? 'border-brand/50' : 'border-line'} bg-raised p-3" data-season="${s.year}">
                <div class="flex flex-wrap items-center gap-2"><strong>${esc(s.label || `Sezon ${s.year}`)}</strong>
                    ${s.isActive ? '<span class="chip-ok">aktywny</span>' : ''}${s.isFinished ? '<span class="chip-muted">archiwum</span>' : ''}${s.year === S.season ? '<span class="chip-brand">edytujesz</span>' : ''}</div>
                <div class="text-xs text-muted">${s.matches} meczów · ${s.predictions} typów · ${s.teams.length} drużyn · blokada ${T.lockLabel(s.lockMinutes)}</div>
                <div class="flex flex-wrap gap-1.5 mt-2">
                    ${s.year === S.season ? '' : `<button data-act="edit-season" data-year="${s.year}" class="btn-ghost btn-sm">Edytuj ten sezon</button>`}
                    ${s.isActive ? '' : `<button data-act="activate-season" data-year="${s.year}" class="btn-ok btn-sm">Ustaw jako aktywny</button>`}
                    ${s.isFinished ? `<button data-act="reopen-season" data-year="${s.year}" class="btn-ghost btn-sm">Otwórz ponownie</button>` : ''}
                    ${!s.isActive && !s.predictions && S.seasons.length > 1 ? `<button data-act="delete-season" data-year="${s.year}" class="btn-danger btn-sm">Usuń</button>` : ''}
                </div>
            </div>`).join('')}</div>
    </section>
    <details class="card group">
        <summary class="card-pad cursor-pointer list-none flex items-center justify-between"><span class="section-title">🆕 Nowy sezon</span><span class="text-muted group-open:rotate-180 transition">▾</span></summary>
        <div class="px-4 pb-4">${t && !t.error ? `
            <p class="text-sm text-muted mb-3">Obecny sezon zostaje nietknięty.${t.inherits ? ` Punktacja${t.inherits.scraperUrls ? ', źródła wyników' : ''} i inne nazwy drużyn przejdą z sezonu ${t.inherits.year}.` : ''} <span id="ns-from">${teamsFrom(t)}</span></p>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div><label class="label" for="ns-year">Rok</label><input type="number" id="ns-year" class="input" value="${t.year}" data-prev="${t.year}"></div>
                <div class="col-span-2 sm:col-span-1 order-last sm:order-none"><label class="label" for="ns-label">Nazwa</label><input id="ns-label" class="input" value="${esc(t.label)}"></div>
                <div><label class="label" for="ns-lock">Blokada (min)</label><input type="number" id="ns-lock" class="input" value="${t.lockMinutes}" min="0"></div>
            </div>
            <label class="label mt-2" for="ns-teams">Drużyny (jedna na linię) — sprawdź awans, spadek i sponsorów</label>
            <textarea id="ns-teams" rows="8" class="input py-2 font-mono text-xs">${esc(t.teams.join('\n'))}</textarea>
            <label class="option-row"><span><span class="font-bold">Przepisz graczy z poprzedniego sezonu</span><span class="hint block">Tylko aktywne konta. Skład zmienisz potem w zakładce Gracze.</span></span><input type="checkbox" id="ns-copy" class="switch" checked></label>
            <div class="flex flex-wrap gap-2 mt-2">
                <button data-act="new-season" data-activate="0" class="btn-primary btn-sm">Zapisz (nieaktywny)</button>
                <button data-act="new-season" data-activate="1" class="btn-ok btn-sm">Zapisz i aktywuj</button>
            </div>` : skeleton}
        </div>
    </details>`;
}

const teamsFrom = t => (t.teamsFrom === 'preset' ? `Dla ${t.year} mam gotowy terminarz — skład ligi jest już wpisany.` : t.teamsFrom ? `Drużyny skopiowane z ${t.teamsFrom} — popraw skład ligi.` : '');

/* ---------------- ZAKOŃCZENIE ---------------- */

/** Zwycięzca i przegrany dwumeczu o danej nazwie (nazwę wpisuje kreator fazy finałowej). */
function tieByLabel(name) {
    const ms = S.data.matches.filter(m => (m.note || '').startsWith(name) && T.hasResult(m));
    if (ms.length < 2) return null;
    const sum = {};
    ms.forEach(m => { sum[m.homeTeam] = (sum[m.homeTeam] || 0) + m.homeScore; sum[m.awayTeam] = (sum[m.awayTeam] || 0) + m.awayScore; });
    const t = Object.entries(sum).sort((a, b) => b[1] - a[1]);
    return t.length === 2 && t[0][1] !== t[1][1] ? { winner: t[0][0], loser: t[1][0] } : null;
}

function sezonKoniec(info) {
    const teams = seasonTeams();
    const res = info.results || {};
    const ws = info.winnerSurprise || { prize: '', message: '', revealedBy: [] };
    const topts = sel => '<option value="">—</option>' + teams.map(t => `<option value="${esc(t)}" ${sel === t ? 'selected' : ''}>${esc(t)}</option>`).join('');
    const fin = tieByLabel('Finał'), third = tieByLabel('Mecz o 3. miejsce'), seventh = tieByLabel('Mecz o 7. miejsce');
    const hint = { champion: fin && fin.winner, bronze: third && third.winner, relegation: seventh && seventh.loser };
    const hinted = Object.keys(hint).some(k => hint[k] && !res[k]);
    const left = S.data.matches.filter(m => !T.hasResult(m) && !m.voidPredictions).length;
    return `
    <section class="card card-pad mb-4">
        <h2 class="section-title mb-3">🏆 Mistrz Typera ${S.season}</h2>
        ${finaleStatus(info)}
        <h3 class="eyebrow mt-4 mb-1">🎁 Niespodzianka dla Mistrza Typera</h3>
        <p class="text-sm text-muted mb-2">Zobaczy ją tylko zwycięzca — w swoim panelu, jako zdrapkę z konfetti, gdy zamkniesz sezon. Pozostali widzą podium, ale nie treść nagrody.</p>
        <div class="grid gap-2">
            <div><label class="label" for="fin-prize">Nagroda</label><input id="fin-prize" class="input" maxlength="200" value="${esc(ws.prize)}" placeholder="np. kask z autografem, bilety na finał, pizza na koszt reszty"></div>
            <div><label class="label" for="fin-msg">Wiadomość od organizatora</label><textarea id="fin-msg" rows="2" maxlength="1000" class="input py-2" placeholder="np. Odbiór nagrody przy grillu na otwarcie sezonu!">${esc(ws.message)}</textarea></div>
        </div>
        <button data-act="save-surprise" class="btn-ghost btn-sm mt-2">Zapisz niespodziankę</button>
    </section>
    <section class="card card-pad">
        <h2 class="section-title mb-1">Wyniki ligi i typy sezonowe</h2>
        <p class="text-sm text-muted mb-3">Wskaż wyniki ligi — gracze dostaną punkty za trafione typy sezonowe (${S.data.season.scoring.longTermEach} pkt za każdy).</p>
        ${left ? `<p class="mb-3 rounded-xl border border-warn/40 bg-warn/10 text-warn px-3 py-2 text-sm font-bold">${left} ${plural(left, 'mecz nie ma', 'mecze nie mają', 'meczów nie ma')} jeszcze wyniku.</p>` : ''}
        ${hinted ? '<p class="mb-3 text-sm text-ok font-bold">✓ Podpowiedź z dwumeczów fazy finałowej jest już wybrana — sprawdź ją z komunikatem ligi.</p>' : ''}
        <div class="grid sm:grid-cols-3 gap-2">
            <div><label class="label" for="fin-c">Mistrz Polski</label><select id="fin-c" class="input">${topts(res.champion || hint.champion)}</select></div>
            <div><label class="label" for="fin-b">Brąz</label><select id="fin-b" class="input">${topts(res.bronze || hint.bronze)}</select></div>
            <div><label class="label" for="fin-r">Spadek</label><select id="fin-r" class="input">${topts(res.relegation || hint.relegation)}</select></div>
        </div>
        <label class="option-row"><span><span class="font-bold">Zamknij sezon i ogłoś Mistrza Typera</span><span class="hint block">Gracze nie będą mogli typować. Mistrz dostaje powiadomienie i zdrapkę z niespodzianką, reszta — wiadomość o końcu sezonu. Można otworzyć ponownie.</span></span><input type="checkbox" id="fin-mark" class="switch" ${S.data.season.isFinished ? 'checked' : ''}></label>
        <button data-act="finish-season" class="btn-primary btn-sm mt-2">Rozlicz typy sezonowe</button>
    </section>`;
}

function finaleStatus(info) {
    const ws = (info && info.winnerSurprise) || { revealedBy: [] };
    const rank = S.data.ranking || [];
    const f = S.data.finale;
    if (f) {
        return `<div class="champ-card !p-4 flex items-center gap-3">
            <span class="text-3xl" aria-hidden="true">🏆</span>
            <div class="min-w-0 flex-1"><div class="text-[11px] font-bold uppercase tracking-wider text-gold">Mistrz Typera ${S.season}</div>
                <div class="display text-2xl truncate">${f.champions.map(esc).join(', ')}</div>
                <div class="text-xs text-white/75 mt-1">${f.champions.map(n => `${esc(n)}: ${ws.revealedBy.includes(n) ? '🎁 niespodzianka odebrana ✓' : f.hasSurprise ? 'jeszcze nie zdrapał karty' : 'brak niespodzianki — dopisz ją poniżej'}`).join(' · ')}</div></div>
        </div>`;
    }
    const top = rank.filter(r => r.points > 0 && r.position === 1);
    return `<div class="rounded-2xl border border-gold/40 bg-gold/5 p-3 text-sm">
        <strong>Sezon trwa.</strong> ${top.length ? `Gdyby zamknąć go teraz, Mistrzem Typera ${top.length > 1 ? 'zostaliby ex aequo' : 'zostałby'}: <strong>${top.map(r => esc(r.nickname)).join(', ')}</strong> (${top[0].points} pkt).` : 'Nikt jeszcze nie zdobył punktów.'}
    </div>`;
}

/* ---------------- POZA SEKCJĄ SEZON: ogłoszenia, linki, eksport, dziennik ---------------- */

function announcementCard() {
    const a = S.data.season.announcement;
    return `<section class="card card-pad mt-4">
        <h2 class="section-title mb-1">📣 Ogłoszenie dla graczy</h2>
        <p class="text-sm text-muted mb-3">Pasek na stronie głównej i w panelach graczy, np. zmiana terminu kolejki.${a ? ` Opublikowane ${relTime(a.at)}.` : ''}</p>
        <textarea id="ann-text" rows="2" maxlength="300" class="input py-2" aria-label="Treść ogłoszenia" placeholder="np. Mecz w Lublinie przełożony na niedzielę — sprawdźcie typy!">${esc(a ? a.text : '')}</textarea>
        <label class="option-row !py-2"><span class="text-sm font-semibold">Wyślij też powiadomienie na telefony</span><input type="checkbox" class="switch" id="ann-push"></label>
        <div class="flex flex-wrap gap-2 mt-2"><button data-act="announce" class="btn-primary btn-sm">${a ? 'Zmień ogłoszenie' : 'Opublikuj'}</button>
            ${a ? '<button data-act="announce-clear" class="btn-ghost btn-sm">Usuń ogłoszenie</button>' : ''}</div>
    </section>`;
}

function playersToolbar() {
    const inSeason = activePlayers().length;
    if (!S.players.length) return '';
    return `<div class="flex flex-wrap items-center gap-2 mb-3">
        ${inSeason ? `<button data-act="copy-all-links" class="btn-ghost btn-sm">🔗 Skopiuj linki wszystkich (${inSeason})</button>` : ''}
        <button data-act="open-roster" class="btn-ghost btn-sm">👥 Kto gra w sezonie ${S.season}</button>
    </div>`;
}

/** Skład sezonu: jedna lista z zaznaczonymi graczami i jeden zapis. */
function openRoster() {
    const tips = p => S.predictions.filter(x => x.nickname === p.nickname).length;
    openSheet({
        title: `Kto gra w sezonie ${S.season}`,
        subtitle: 'Zaznaczeni są w rankingu, mogą typować i dostają przypomnienia',
        body: `
        <div class="flex gap-2 mb-1"><button data-act="roster-all" data-on="1" class="btn-ghost btn-sm">Zaznacz wszystkich</button><button data-act="roster-all" data-on="0" class="btn-ghost btn-sm">Odznacz wszystkich</button></div>
        <p class="text-xs text-muted mb-1">Kto ma już typy w tym sezonie, zostaje w rankingu także po wypisaniu. Żeby zniknął, użyj „Usuń typy z sezonu” w jego karcie.</p>
        ${S.players.map(p => `<label class="option-row"><span><span class="font-bold">${esc(p.nickname)}</span>
            <span class="hint block">${[p.isActive ? '' : 'konto wstrzymane', tips(p) ? `${tips(p)} ${plural(tips(p), 'typ', 'typy', 'typów')} w tym sezonie` : 'bez typów w tym sezonie'].filter(Boolean).join(' · ')}</span></span>
            <input type="checkbox" class="switch shrink-0" data-roster="${esc(p.nickname)}" aria-label="${esc(p.nickname)}" ${p.seasons.includes(S.season) ? 'checked' : ''}></label>`).join('')}`,
        foot: '<button data-act="close-sheet" class="btn-ghost flex-1">Anuluj</button><button data-act="roster-save" class="btn-primary flex-1">Zapisz skład</button>'
    });
}

function exportCard() {
    const b = (what, name) => `<button data-act="export" data-what="${what}" class="btn-ghost btn-sm">${name}</button>`;
    return `<section class="card card-pad mb-4">
        <h2 class="section-title mb-1">📊 Eksport do arkusza</h2>
        <p class="text-sm text-muted mb-3">Pliki CSV sezonu ${S.season} — otworzy je Excel i Arkusze Google. Bez linków graczy.</p>
        <div class="flex flex-wrap gap-2">${b('ranking', 'Ranking')}${b('predictions', 'Wszystkie typy')}${b('schedule', 'Terminarz i wyniki')}</div>
    </section>`;
}

function changeLogCard() {
    const log = extra('log');
    const list = Array.isArray(log) ? log.slice(0, S.logAll ? 200 : 8) : [];
    return `<section class="card card-pad mb-4">
        <h2 class="section-title mb-1">📜 Dziennik zmian</h2>
        <p class="text-sm text-muted mb-2">Co i kiedy zmieniono w panelu, także typy poprawione przez admina.</p>
        ${!log ? '<div class="skeleton h-20"></div>' : list.length ? `<ul class="divide-y divide-line text-sm">${list.map(l => `<li class="py-2"><span class="block text-xs text-muted">${T.fmtDateTime(l.createdAt)}${l.season ? ` · sezon ${l.season}` : ''}</span>${esc(l.summary)}</li>`).join('')}</ul>
            ${log.length > 8 && !S.logAll ? `<button data-act="log-all" class="btn-ghost btn-sm mt-2">Pokaż więcej (${log.length})</button>` : ''}` : '<p class="text-sm text-muted">Jeszcze nic nie zmieniono.</p>'}
    </section>`;
}

/* ================= OBSŁUGA ZDARZEŃ ================= */

document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'imp-text') S.importText = t.value;
    if (t.id === 'ns-teams') t.dataset.dirty = '1';
    if (t.id === 'ns-year' && /^20\d\d$/.test(t.value) && t.value !== t.dataset.prev) {
        const name = document.getElementById('ns-label');
        name.value = name.value.split(t.dataset.prev).join(t.value);
        t.dataset.prev = t.value;
    }
    // zmieniona godzina = godzina znana (sama zmiana dnia tego nie znaczy)
    if (t.matches('[data-rm-date]') && t.value.slice(11) !== t.dataset.orig.slice(11)) t.closest('[data-rm]').querySelector('[data-rm-tbc]').checked = false;
});

document.addEventListener('change', async e => {
    const t = e.target;
    if (t.id !== 'ns-year' || !/^20\d\d$/.test(t.value)) return;
    // inny rok = być może inny skład ligi (gotowy terminarz albo poprzedni sezon)
    try {
        const tpl = await api('GET', `/api/admin/season/template?year=${t.value}`);
        const teams = document.getElementById('ns-teams'), from = document.getElementById('ns-from');
        if (!teams || !t.isConnected || Number(t.value) !== tpl.year) return;
        if (!teams.dataset.dirty) { teams.value = tpl.teams.join('\n'); from.textContent = teamsFrom(tpl); }
    } catch (err) { /* formularz działa dalej bez podpowiedzi */ }
});

const linesOf = id => document.getElementById(id).value.split('\n').map(t => t.trim()).filter(Boolean);

Object.assign(ACTIONS, {
    /* --- zasady, tabela, źródła, zakończenie --- */
    'league-source': btn => {
        const box = document.getElementById('auto-urls');
        if (!box.value.includes(btn.dataset.url)) box.value = [btn.dataset.url, ...box.value.split('\n').filter(x => x.trim())].join('\n');
        btn.remove();
        T.toast('Dopisane — zapisz źródła.');
    },
    'lock-preset': btn => { document.getElementById('set-lock').value = btn.dataset.v; },
    'save-lock': async btn => {
        const v = document.getElementById('set-lock').value;
        if (v === '' || Number(v) < 0) return T.toast('Podaj liczbę minut (0 lub więcej).', 'err');
        await act('/api/admin/season/settings', { lockMinutes: Number(v) }, { btn });
    },
    'save-scoring': async btn => {
        const scoring = {};
        document.querySelectorAll('[data-score]').forEach(i => { scoring[i.dataset.score] = i.value; });
        if (Object.values(scoring).some(v => v === '' || Number(v) < 0)) return T.toast('Uzupełnij wszystkie pola punktacji.', 'err');
        if (!(await confirmBox({ title: 'Zmienić punktację?', message: 'Wszystkie typy sezonu zostaną przeliczone według nowych zasad. Gracze zobaczą nowe punkty od razu.', confirm: 'Zapisz i przelicz', danger: true }))) return;
        await act('/api/admin/season/settings', { scoring }, { btn });
    },
    'adj-add': () => {
        const tpl = document.getElementById('adj-template');
        document.getElementById('adj-list').insertAdjacentHTML('beforeend', tpl.innerHTML);
    },
    'adj-remove': btn => btn.closest('[data-adj]').remove(),
    'adj-save': async btn => {
        const rows = [...document.querySelectorAll('#adj-list [data-adj]')].map(r => ({
            team: r.querySelector('[data-adj-team]').value,
            points: Number(r.querySelector('[data-adj-points]').value),
            reason: r.querySelector('[data-adj-reason]').value.trim()
        }));
        const bad = rows.filter(r => !r.points);
        if (bad.length) return T.toast('Każda korekta musi mieć liczbę punktów (np. -2 albo 1).', 'err');
        await act('/api/admin/season/settings', { standingsAdjustments: rows }, { btn });
    },
    'save-auto': async btn => {
        const urls = document.getElementById('auto-urls').value.split('\n').map(x => x.trim()).filter(Boolean);
        const wrong = urls.filter(u => !/^https?:\/\//.test(u));
        if (wrong.length) return T.toast(`Adres musi zaczynać się od https://: ${wrong[0]}`, 'err');
        const aliases = {};
        document.querySelectorAll('[data-alias]').forEach(i => { const list = i.value.split(',').map(x => x.trim()).filter(Boolean); if (list.length) aliases[i.dataset.alias] = list; });
        await act('/api/admin/season/settings', { scraperUrls: urls, teamAliases: aliases }, { btn });
    },
    'reopen-season': async btn => { await act('/api/admin/season/reopen', { season: Number(btn.dataset.year) }, { btn }); },
    'finish-season': async btn => {
        const v = id => document.getElementById(id).value;
        const mark = document.getElementById('fin-mark').checked;
        if (!v('fin-c') && !v('fin-b') && !v('fin-r')) return T.toast('Wskaż przynajmniej jedną drużynę.', 'err');
        const picked = [v('fin-c'), v('fin-b'), v('fin-r')].filter(Boolean);
        if (new Set(picked).size !== picked.length) return T.toast('Mistrz, brąz i spadkowicz muszą być różnymi drużynami.', 'err');
        const left = S.data.matches.filter(m => !T.hasResult(m) && !m.voidPredictions).length;
        const leaders = (S.data.ranking || []).filter(r => r.points > 0 && r.position === 1).map(r => r.nickname);
        if (!(await confirmBox({ title: mark ? 'Zamknąć sezon i ogłosić mistrza?' : 'Rozliczyć typy sezonowe?', message: `Mistrz Polski: ${esc(v('fin-c') || '—')}, brąz: ${esc(v('fin-b') || '—')}, spadek: ${esc(v('fin-r') || '—')}.${mark && left ? ` Uwaga: ${left} ${plural(left, 'mecz nie ma', 'mecze nie mają', 'meczów nie ma')} wyniku.` : ''}${mark ? ` Sezon zostanie zamknięty${leaders.length ? `, a Mistrzem Typera zostanie ${esc(leaders.join(', '))} (po doliczeniu typów sezonowych kolejność może się zmienić)` : ''}.` : ''}`, confirm: mark ? 'Zamknij i ogłoś' : 'Rozlicz' }))) return;
        await act('/api/admin/season/finish', { champion: v('fin-c'), bronze: v('fin-b'), relegation: v('fin-r'), markFinished: mark, prize: v('fin-prize'), message: v('fin-msg') }, { btn });
    },
    'save-surprise': async btn => {
        const v = id => document.getElementById(id).value;
        await act('/api/admin/season/settings', { winnerSurprise: { prize: v('fin-prize'), message: v('fin-msg') } }, { btn });
    },

    /* --- przygotowanie, terminarz --- */
    'import-preview': async btn => {
        const preset = btn.dataset.preset ? Number(btn.dataset.preset) : null;
        const payload = preset ? { preset } : { text: document.getElementById('imp-text').value };
        if (!preset && !payload.text.trim()) return T.toast('Wklej terminarz.', 'err');
        const box = document.getElementById('imp-teams');
        if (!preset && box) payload.teams = linesOf('imp-teams');
        const out = await act('/api/admin/schedule-import', { ...payload, dryRun: true }, { btn, reload: false, quiet: true });
        if (out) openImportPreview(out, payload);
    },
    'league-now': async btn => { T.toast('Sprawdzam stronę ligi…'); await act('/api/admin/jobs/league', {}, { btn }); },
    'import-league': async btn => {
        T.toast('Pobieram stronę ligi…');
        const out = await act('/api/admin/schedule-import', { league: true, dryRun: true }, { btn, reload: false, quiet: true });
        if (out) openImportPreview(out, { league: true });
    },
    'import-save': async btn => {
        const box = sheet.el.querySelector('#imp-remove');
        const removeMissing = !!(box && box.checked);
        const payload = sheet.payload;
        if (removeMissing && !(await confirmBox({ title: 'Usunąć brakujące mecze?', message: 'Mecze rundy zasadniczej, których nie ma na liście, znikną razem z typami graczy.', confirm: 'Zapisz i usuń', danger: true }))) return;
        const out = await act('/api/admin/schedule-import', { ...payload, removeMissing }, { btn, onDone: () => { S.importText = ''; S.round = null; } });
        if (out) { closeSheet(); go('sezon/start'); }
    },
    'kask-fill': async btn => { await act('/api/admin/kask-fill', { mode: btn.dataset.mode }, { btn }); },
    'edit-round': () => openRoundEditor(S.round),
    'round-save': async btn => {
        const matches = [...sheet.el.querySelectorAll('[data-rm]')].map(row => {
            const m = matchById(row.dataset.rm);
            const date = row.querySelector('[data-rm-date]'), tbc = row.querySelector('[data-rm-tbc]').checked, kask = row.querySelector('[data-rm-kask]').checked;
            const out = { matchId: row.dataset.rm };
            if (!date.disabled && date.value && date.value !== date.dataset.orig) out.matchDate = date.value;
            if (!date.disabled && tbc !== !!m.timeTbc) out.timeTbc = tbc;
            if (kask !== !!m.isMatchOfTheRound) out.isMatchOfTheRound = kask;
            return out;
        }).filter(x => Object.keys(x).length > 1);
        if (!matches.length) { closeSheet(); return T.toast('Bez zmian'); }
        const jawne = matches.filter(x => x.matchDate && !T.hasResult(matchById(x.matchId)) && T.isLocked(matchById(x.matchId), lockMin()));
        if (jawne.length && !(await confirmBox({ title: 'Typy są już jawne', message: `${jawne.map(x => esc(label(matchById(x.matchId)))).join(', ')}: po zmianie terminu typy zostaną zamrożone.`, confirm: 'Zmień termin' }))) return;
        const out = await act('/api/admin/round-edit', { matches }, { btn });
        if (out) closeSheet();
    },
    'schedule-preview': async btn => {
        const body = schedulePayload();
        if (!body) return;
        const out = await act('/api/admin/generate-schedule', { ...body, dryRun: true }, { btn, reload: false });
        if (!out) return;
        const pre = document.getElementById('gen-preview');
        pre.classList.remove('hidden');
        pre.textContent = out.schedule.map(m => `R${String(m.round).padStart(2, '0')}  ${T.fmtDay(m.matchDate)} ${T.fmtTime(m.matchDate)}  ${m.homeTeam} – ${m.awayTeam}`).join('\n');
    },
    'schedule-save': async btn => {
        const body = schedulePayload();
        if (!body) return;
        const replace = btn.dataset.replace === '1';
        if (replace && !(await confirmBox({ title: 'Zastąpić terminarz?', message: `Wszystkie mecze sezonu ${S.season} i typy graczy zostaną usunięte i wygenerowane od nowa.`, confirm: 'Zastąp', danger: true }))) return;
        await act('/api/admin/generate-schedule', { ...body, replace }, { btn });
    },

    /* --- faza finałowa --- */
    'play-stage': btn => { S.playStage = btn.dataset.stage; render(); },
    'tie-swap': btn => {
        const box = btn.closest('[data-tie]'), h = box.querySelector('[data-tie-home]'), a = box.querySelector('[data-tie-away]');
        [h.value, a.value] = [a.value, h.value];
    },
    'tie-remove': btn => btn.closest('[data-tie]').remove(),
    'ties-save': async btn => {
        const ties = [...document.querySelectorAll('#ties [data-tie]')].map(b => ({
            kind: b.dataset.tie, home: b.querySelector('[data-tie-home]').value, away: b.querySelector('[data-tie-away]').value,
            leg1: b.querySelector('[data-tie-leg="0"]').value, leg2: b.querySelector('[data-tie-leg="1"]').value,
            tbc1: b.querySelector('[data-tie-tbc="0"]').checked, tbc2: b.querySelector('[data-tie-tbc="1"]').checked
        }));
        if (!ties.length) return T.toast('Zostaw co najmniej jedną parę.', 'err');
        const stage = document.querySelector('[data-act="play-stage"][aria-current="true"]').dataset.stage;
        const plan = S.extra[`playoff-plan?stage=${stage}`];
        if (plan && !plan.ready && !(await confirmBox({ title: 'Dodać mimo ostrzeżeń?', message: 'Wcześniejsza faza nie jest jeszcze rozstrzygnięta, więc pary mogą się zmienić.', confirm: 'Dodaj mimo to' }))) return;
        const out = await act('/api/admin/playoff-create', { stage, ties }, { btn });
        if (out) go(`mecze/${out.rounds[0]}`);
    },

    /* --- zasady --- */
    'save-label': async btn => { await act('/api/admin/season/settings', { label: document.getElementById('set-label').value }, { btn }); },
    'stage-add': () => document.getElementById('stage-list').insertAdjacentHTML('beforeend', stageRow('')),
    'stage-remove': btn => btn.closest('[data-stage-row]').remove(),
    'stage-save': async btn => {
        const first = Number(document.getElementById('stage-first').value);
        const names = [...document.querySelectorAll('#stage-list input')].map(i => i.value.trim());
        if (!Number.isInteger(first) || first < 1) return T.toast('Podaj numer pierwszej rundy.', 'err');
        if (!names.length || names.some(n => !n)) return T.toast('Każda runda musi mieć nazwę (zbędne usuń ✕).', 'err');
        await act('/api/admin/season/settings', { stageNames: Object.fromEntries(names.map((n, i) => [first + i, n])) }, { btn });
    },
    'team-rename': async btn => {
        const row = btn.closest('[data-team]');
        const from = row.dataset.team, to = row.querySelector('input').value.trim();
        if (!to || to === from) return T.toast('Wpisz nową nazwę.', 'err');
        if (!(await confirmBox({ title: 'Zmienić nazwę drużyny?', message: `${esc(from)} → ${esc(to)} we wszystkich meczach, typach sezonowych i wynikach sezonu ${S.season}.`, confirm: 'Zmień nazwę' }))) return;
        await act('/api/admin/team-rename', { from, to }, { btn });
    },
    'save-teams': async btn => { await act('/api/admin/season', { year: S.season, teams: linesOf('set-teams') }, { btn }); },

    /* --- sezony --- */
    'edit-season': async btn => {
        S.season = Number(btn.dataset.year);
        localStorage.setItem('adminSeason', S.season);
        S.round = null;
        S.resultEdits.clear();
        await loadAll();
        T.toast(`Edytujesz sezon ${S.season}`);
    },
    'activate-season': async btn => {
        const y = Number(btn.dataset.year);
        const current = S.seasons.find(s => s.isActive && s.year !== y);
        const open = current && !current.isFinished && current.year < y ? ` Sezon ${current.year} nie jest jeszcze rozliczony — możesz to zrobić także później, w „Zakończeniu”.` : '';
        if (!(await confirmBox({ title: `Aktywować sezon ${y}?`, message: `Strona główna i panele graczy przełączą się na ten sezon.${open}`, confirm: 'Aktywuj' }))) return;
        await act('/api/admin/season/activate', { year: y }, { btn });
    },
    'delete-season': async btn => {
        const y = Number(btn.dataset.year);
        if (!(await confirmBox({ title: `Usunąć sezon ${y}?`, message: 'Zniknie z listy razem z terminarzem. Sezonu z typami graczy lub wynikami nie da się usunąć.', confirm: 'Usuń sezon', danger: true }))) return;
        await act('/api/admin/season/delete', { year: y }, { btn, onDone: () => { if (S.season === y) { S.season = null; localStorage.removeItem('adminSeason'); } } });
    },
    'new-season': async btn => {
        const year = Number(document.getElementById('ns-year').value);
        if (!year) return T.toast('Podaj rok sezonu.', 'err');
        if (S.seasons.some(s => s.year === year)) return T.toast(`Sezon ${year} już istnieje — wybierz go z listy.`, 'err');
        const activate = btn.dataset.activate === '1';
        if (activate && !(await confirmBox({ title: `Aktywować sezon ${year}?`, message: 'Gracze od razu zobaczą nowy sezon (na razie bez terminarza).', confirm: 'Zapisz i aktywuj' }))) return;
        const out = await act('/api/admin/season', {
            season: undefined, year, label: document.getElementById('ns-label').value.trim(),
            lockMinutes: document.getElementById('ns-lock').value, teams: linesOf('ns-teams'), copyPlayers: document.getElementById('ns-copy').checked, activate
        }, { btn, onDone: () => { S.season = year; S.round = null; S.resultEdits.clear(); localStorage.setItem('adminSeason', year); } });
        if (out) go('sezon/start');
    },

    /* --- ogłoszenia, gracze, dziennik --- */
    announce: async btn => {
        const text = document.getElementById('ann-text').value.trim();
        const send = document.getElementById('ann-push').checked;
        if (!text) return T.toast('Wpisz treść ogłoszenia.', 'err');
        if (send && !(await confirmBox({ title: 'Wysłać powiadomienie?', message: `Ogłoszenie trafi na telefony ${activePlayers().length} graczy, którzy mają włączone powiadomienia.`, confirm: 'Opublikuj i wyślij' }))) return;
        await act('/api/admin/announcement', { text, push: send }, { btn });
    },
    'announce-clear': async btn => { await act('/api/admin/announcement', { text: '' }, { btn }); },
    'copy-all-links': () => copyText(activePlayers().map(p => `${p.nickname}: ${playerLink(p.token)}`).join('\n'), 'Linki skopiowane — każdemu wyślij tylko jego link'),
    'open-roster': openRoster,
    'roster-all': btn => { sheet.el.querySelectorAll('[data-roster]').forEach(x => { x.checked = btn.dataset.on === '1'; }); },
    'roster-save': async btn => {
        const nicknames = [...sheet.el.querySelectorAll('[data-roster]:checked')].map(x => x.dataset.roster);
        if (await act('/api/admin/season/players', { nicknames }, { btn })) closeSheet();
    },
    'log-all': () => { S.logAll = true; render(); }
});

function schedulePayload() {
    const startDate = document.getElementById('gen-start').value;
    if (!startDate) { T.toast('Wybierz poniedziałek pierwszej kolejki.', 'err'); return null; }
    const slots = [];
    document.querySelectorAll('[data-slot-day]').forEach(sel => {
        const time = document.querySelector(`[data-slot-time="${sel.dataset.slotDay}"]`).value;
        if (time) slots.push({ dayOffset: Number(sel.value), time });
    });
    return {
        season: S.season, teams: linesOf('gen-teams'), startDate, slots,
        skipWeeks: document.getElementById('gen-skip').value.split(',').map(n => Number(n.trim())).filter(Boolean)
    };
}
