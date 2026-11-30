/**
 * Paneles «Perfil» y «Combustible» de la UI compartida.
 *
 * El perfil guarda los datos del vehículo y permite ajustar el kilometraje a
 * mano (con historial). El kilometraje vigente es el más reciente entre la
 * última tanqueada y esos ajustes manuales; si no hay ninguno, se usa el
 * kilometraje inicial. Combustible es un formulario corto pensado para el móvil.
 */
import { getLang, onLang, t } from './i18n.js';
import { FuelStore, FUEL_KEY, MAINTENANCE_TYPES, newId } from './fuel-store.js';
import {
    clamp, deriveFuelFields, entryTimestamp, fuelMetrics, latestEffectiveKm,
    liveFuelEstimate, localDateTime, maintenanceStatus, round, toNumber,
} from './fuel-model.js';
import { buildVehicleReport, downloadBlob } from './profile-export.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtNum(value, decimals = 1) {
    const n = toNumber(value);
    if (n == null) return '—';
    return n.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

function gaugeMax(value) {
    const n = toNumber(value) || 0;
    return Math.max(20, Math.ceil(n * 1.25 / 10) * 10);
}

/** Gauge circular reutilizable en Tiempo real y Gráficas. */
export function createGauge() {
    const el = document.createElement('div');
    el.className = 'fuel-gauge';
    el.setAttribute('role', 'img');
    el.innerHTML = '<span class="g-inner"><span class="g-value">—</span><span class="g-unit"></span></span><span class="g-label"></span>';
    const valueEl = el.querySelector('.g-value');
    const unitEl = el.querySelector('.g-unit');
    const labelEl = el.querySelector('.g-label');
    return {
        el,
        update({ value, min = 0, max = 100, unit = '', label = '' } = {}) {
            const n = toNumber(value);
            const span = (max - min) || 1;
            const pct = n == null ? 0 : clamp((n - min) / span * 100, 0, 100);
            el.style.setProperty('--pct', String(round(pct, 1)));
            el.style.setProperty('--gauge-color', n == null || pct < 30 ? 'var(--bad)' : pct < 60 ? 'var(--warn)' : 'var(--ok)');
            valueEl.textContent = n == null ? '—' : fmtNum(n, 1);
            unitEl.textContent = unit;
            labelEl.textContent = label;
            el.setAttribute('aria-label', `${label || ''}: ${valueEl.textContent} ${unit}`.trim());
        },
    };
}

export function startFuelUI({ toast = () => {}, onLog = () => {}, getLiveSample = () => null, storage, client, getTrips = () => null, pushAlert = () => {}, onVehicleChange = () => {} } = {}) {
    const store = new FuelStore(storage);
    const liveGauge = createGauge();
    const historyGauge = createGauge();
    $('fuelLiveGauge')?.appendChild(liveGauge.el);
    $('fuelHistoryGauge')?.appendChild(historyGauge.el);

    let editingProfile = null;
    let editingKm = null;
    let editingFuel = null;
    let editingMaint = null;
    let touchedFuel = new Set();
    const notifiedMaint = new Set();
    let sample = getLiveSample() || null;
    let metrics = fuelMetrics([]);

    const activeId = () => store.activeProfileId;
    const profile = () => store.profile(activeId());
    const cur = () => store.currency || 'USD';
    const currentKm = () => latestEffectiveKm(
        profile(),
        store.fuelLogs(activeId() || '__none__'),
        store.odometer(activeId() || '__none__'),
        store.maintenance(activeId() || '__none__'),
    );
    const money = (v) => {
        const n = toNumber(v);
        return n == null ? '—' : `${cur()} ${fmtNum(n, 2)}`;
    };
    const typeLabel = (key) => t(`fuel.${key || 'type1'}`);
    const when = (e) => `${e.date || ''} ${e.time || ''}`.trim() || (entryTimestamp(e) ? new Date(entryTimestamp(e)).toLocaleString() : '');
    const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    const setHidden = (id, hidden) => { const el = $(id); if (el) el.hidden = hidden; };

    function computeMetrics() {
        const id = activeId();
        metrics = fuelMetrics(store.fuelLogs(id || '__none__'), { odometerEntries: store.odometer(id || '__none__') });
        return metrics;
    }

    // ── Perfiles ─────────────────────────────────────────────
    function renderProfiles() {
        const profiles = store.profiles();
        const options = profiles.length
            ? profiles.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')
            : `<option value="">${esc(t('fuel.noProfiles'))}</option>`;
        for (const id of ['profileProfile', 'fuelProfile', 'maintProfile']) {
            const sel = $(id);
            if (!sel) continue;
            sel.innerHTML = options;
            sel.value = activeId() || '';
        }
        const p = profile();
        const now = currentKm();
        const info = p
            ? `${p.name} · ${fmtNum(now.km, 0)} km · ${typeLabel(p.fuelType)}`
            : t('fuel.chooseProfile');
        setText('profileProfileInfo', info);
        setText('fuelProfileInfo', info);
        const none = !profiles.length;
        for (const id of ['kmSave', 'fuelSave', 'maintSave', 'exportJson', 'exportHtml']) { const b = $(id); if (b) b.disabled = none; }
        if (none) setText('exportInfo', t('fuel.chooseProfile'));
    }

    function fillProfileForm(p) {
        editingProfile = p?.id || null;
        $('pfName').value = p?.name || '';
        $('pfFuelType').value = p?.fuelType || 'type1';
        $('pfTank').value = p?.tankCapacity ?? '';
        $('pfInitialKm').value = p?.initialKm ?? '';
        $('pfInitialKm').disabled = !!p;   // inicial queda fijo tras crear el perfil
        $('pfBrand').value = p?.brand || '';
        $('pfModel').value = p?.model || '';
        $('pfYear').value = p?.year || '';
        $('pfPlate').value = p?.plate || '';
        $('pfNotes').value = p?.notes || '';
        setText('pfSave', t('common.save'));
        setHidden('pfCancel', !editingProfile);
        setHidden('pfDelete', !editingProfile);
        $('profileForm').classList.toggle('edited', !!editingProfile);
    }

    // Al abrir la app (o cambiar de vehículo) el formulario muestra el perfil
    // activo, listo para editar. «Nuevo vehículo» es la única forma de vaciarlo.
    function syncProfileForm() { fillProfileForm(profile()); }

    $('profileForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const existing = editingProfile ? store.profile(editingProfile) : null;
        const data = {
            id: editingProfile || newId('veh'),
            createdAt: existing?.createdAt,
            name: $('pfName').value.trim(),
            fuelType: $('pfFuelType').value,
            tankCapacity: toNumber($('pfTank').value),
            initialKm: existing ? existing.initialKm : toNumber($('pfInitialKm').value),
            brand: $('pfBrand').value.trim(),
            model: $('pfModel').value.trim(),
            year: $('pfYear').value.trim(),
            plate: $('pfPlate').value.trim(),
            notes: $('pfNotes').value.trim(),
        };
        if (!data.name || !(data.tankCapacity > 0) || data.initialKm == null) {
            toast(t('profile.initialHint'));
            return;
        }
        try {
            const previousActive = activeId();
            const saved = store.saveProfile(data);
            if (!activeId()) store.setActiveProfile(saved.id);
            if (activeId() !== previousActive) onVehicleChange(profile());
            syncProfileForm();
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Perfil guardado: ${saved.name}`);
        } catch (err) { toast(err.message); }
    });
    $('pfNew')?.addEventListener('click', () => { fillProfileForm(null); $('pfName')?.focus(); });
    $('pfCancel')?.addEventListener('click', syncProfileForm);
    $('pfDelete')?.addEventListener('click', () => {
        if (!editingProfile || !confirm(t('common.confirmDelete'))) return;
        const wasActive = activeId() === editingProfile;
        store.deleteProfile(editingProfile);
        if (wasActive) onVehicleChange(store.profile(activeId()));
        syncProfileForm();
        resetKmForm();
        resetFuelForm();
        resetMaintForm();
        refresh();
        toast(t('fuel.profileDeleted'));
    });
    $('fuelEditProfile')?.addEventListener('click', () => {
        document.querySelector('.tabs button[data-tab="profile"]')?.click();
        fillProfileForm(profile());
    });

    for (const id of ['profileProfile', 'fuelProfile', 'maintProfile']) {
        $(id)?.addEventListener('change', (e) => {
            store.setActiveProfile(e.target.value || null);
            syncProfileForm();
            onVehicleChange(profile());
            resetKmForm();
            resetFuelForm();
            resetMaintForm();
            refresh();
            onLive(sample);
        });
    }
    $('fuelCurrency')?.addEventListener('change', (e) => {
        store.setCurrency(e.target.value);
        e.target.value = cur();
        refresh();
        onLive(sample);
    });

    // ── Kilometraje manual (inside Perfil) ───────────────────
    function resetKmForm() {
        const now = localDateTime();
        editingKm = null;
        $('kmDate').value = now.date;
        $('kmTime').value = now.time;
        $('kmValue').value = currentKm().km ?? '';
        $('kmNotes').value = '';
        setHidden('kmCancel', true);
        $('kmForm').classList.remove('edited');
    }

    function renderManualKm() {
        const current = currentKm();
        const sourceKey = {
            fuel: 'profile.sourceFuel', manual: 'profile.sourceManual',
            initial: 'profile.sourceInitial', maintenance: 'profile.sourceMaintenance',
            none: 'profile.sourceNone',
        }[current.source] || 'profile.sourceInitial';
        $('latestKm').innerHTML = `<span class="big">${esc(fmtNum(current.km, 0))}<small>km</small></span>
            <span class="when">${esc(t(sourceKey))}${current.t ? ` · ${esc(when(current.entry))}` : ''}</span>`;
        setText('latestKmSource', t(sourceKey));

        const list = store.odometer(activeId() || '__none__');
        $('kmList').innerHTML = list.length ? list.map(e => `
            <article class="fuel-item${editingKm === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(fmtNum(e.km, 0))} km</strong>
                <small>${esc(when(e))}${e.notes ? ` · ${esc(e.notes)}` : ''}</small></div>
              <button type="button" class="btn ghost" data-edit-km="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-km="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`).join('') : `<p class="empty">${esc(t('profile.noData'))}</p>`;
    }

    $('kmForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const existing = editingKm ? store.odometer().find(e => e.id === editingKm) : null;
        const data = {
            id: editingKm || newId('odo'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('kmDate').value,
            time: $('kmTime').value,
            km: toNumber($('kmValue').value),
            notes: $('kmNotes').value.trim(),
        };
        try {
            store.saveOdometer(data);
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Kilometraje guardado: ${fmtNum(data.km, 0)} km`);
        } catch (err) { toast(err.message); }
    });
    $('kmCancel')?.addEventListener('click', resetKmForm);
    $('kmList')?.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-edit-km]');
        const del = e.target.closest('[data-del-km]');
        if (edit) {
            const entry = store.odometer().find(x => x.id === edit.dataset.editKm);
            if (!entry) return;
            editingKm = entry.id;
            $('kmDate').value = entry.date;
            $('kmTime').value = entry.time;
            $('kmValue').value = entry.km;
            $('kmNotes').value = entry.notes;
            setHidden('kmCancel', false);
            $('kmForm').classList.add('edited');
            renderManualKm();
        } else if (del && confirm(t('common.confirmDelete'))) {
            store.deleteOdometer(del.dataset.delKm);
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.deleted'));
        }
    });

    // ── Tanqueos ─────────────────────────────────────────────
    function resetFuelForm() {
        const now = localDateTime();
        const latest = metrics.latestPricePerGallon ?? store.fuelLogs(activeId() || '__none__')[0]?.pricePerGallon;
        editingFuel = null;
        touchedFuel = new Set();
        $('fuelDate').value = now.date;
        $('fuelTime').value = now.time;
        $('fuelKm').value = currentKm().km ?? '';
        $('fuelTotal').value = '';
        $('fuelGallons').value = '';
        $('fuelPrice').value = latest != null ? fmtNum(latest, 2) : '';
        $('fuelType').value = profile()?.fuelType || 'type1';
        $('fuelLevel').value = 100;
        $('fuelNotes').value = '';
        setHidden('fuelCancel', true);
        $('fuelForm').classList.remove('edited');
    }

    $('fuelUseKm')?.addEventListener('click', () => { $('fuelKm').value = currentKm().km ?? ''; });

    function autoFuel(source) {
        touchedFuel.add(source);
        const derived = deriveFuelFields({
            totalPaid: touchedFuel.has('total') ? $('fuelTotal').value : null,
            gallons: touchedFuel.has('gallons') ? $('fuelGallons').value : null,
            pricePerGallon: touchedFuel.has('price') ? $('fuelPrice').value : null,
        });
        if (!touchedFuel.has('total') && derived.totalPaid != null) $('fuelTotal').value = fmtNum(derived.totalPaid, 2);
        if (!touchedFuel.has('gallons') && derived.gallons != null) $('fuelGallons').value = fmtNum(derived.gallons, 2);
        if (!touchedFuel.has('price') && derived.pricePerGallon != null) $('fuelPrice').value = fmtNum(derived.pricePerGallon, 2);
    }
    for (const [id, key] of [['fuelTotal', 'total'], ['fuelGallons', 'gallons'], ['fuelPrice', 'price']]) {
        $(id)?.addEventListener('input', () => autoFuel(key));
    }

    function renderFuel() {
        const list = store.fuelLogs(activeId() || '__none__');
        const byId = new Map(metrics.segments.map(s => [s.to.id, s]));
        $('fuelList').innerHTML = list.length ? list.map(e => {
            const seg = byId.get(e.id);
            const economy = seg ? `${esc(t('fuel.kmPerGal'))} ${esc(fmtNum(seg.kmPerGal, 1))}` : '';
            return `<article class="fuel-item${editingFuel === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(when(e))} · ${esc(fmtNum(e.km, 0))} km</strong>
                <small>${esc(fmtNum(e.gallons, 2))} gal · ${esc(money(e.totalPaid))} · ${esc(fmtNum(e.pricePerGallon, 2))} ${esc(cur())}/gal · ${esc(typeLabel(e.fuelType))}${e.levelAfter < 100 ? ` · ${esc(fmtNum(e.levelAfter, 0))} %` : ''}</small>
                ${economy ? `<small>${economy}${seg.costPerKm != null ? ` · ${esc(money(seg.costPerKm))}/km` : ''}</small>` : ''}
                ${e.notes ? `<small>${esc(e.notes)}</small>` : ''}</div>
              <button type="button" class="btn ghost" data-edit-fuel="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-fuel="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`;
        }).join('') : `<p class="empty">${esc(t('fuel.noMetrics'))}</p>`;
    }

    $('fuelForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const derived = deriveFuelFields({
            totalPaid: $('fuelTotal').value,
            gallons: $('fuelGallons').value,
            pricePerGallon: $('fuelPrice').value,
        });
        if (!(derived.gallons > 0) || derived.totalPaid == null || derived.totalPaid < 0) {
            toast(t('fuel.autoHint'));
            return;
        }
        const existing = editingFuel ? store.fuelLogs().find(e => e.id === editingFuel) : null;
        const data = {
            id: editingFuel || newId('fuel'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('fuelDate').value,
            time: $('fuelTime').value,
            km: toNumber($('fuelKm').value, 0),
            gallons: derived.gallons,
            totalPaid: derived.totalPaid,
            pricePerGallon: derived.pricePerGallon ?? 0,
            fuelType: $('fuelType').value,
            levelAfter: clamp(toNumber($('fuelLevel').value, 100) ?? 100, 5, 100),
            notes: $('fuelNotes').value.trim(),
        };
        try {
            store.saveFuel(data);
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Tanqueo guardado: ${fmtNum(data.gallons, 2)} gal`);
        } catch (err) { toast(err.message); }
    });
    $('fuelCancel')?.addEventListener('click', resetFuelForm);
    $('fuelList')?.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-edit-fuel]');
        const del = e.target.closest('[data-del-fuel]');
        if (edit) {
            const entry = store.fuelLogs().find(x => x.id === edit.dataset.editFuel);
            if (!entry) return;
            editingFuel = entry.id;
            touchedFuel = new Set(['total', 'gallons', 'price']);
            $('fuelDate').value = entry.date;
            $('fuelTime').value = entry.time;
            $('fuelKm').value = entry.km;
            $('fuelTotal').value = fmtNum(entry.totalPaid, 2);
            $('fuelGallons').value = fmtNum(entry.gallons, 2);
            $('fuelPrice').value = fmtNum(entry.pricePerGallon, 2);
            $('fuelType').value = entry.fuelType;
            $('fuelLevel').value = entry.levelAfter;
            $('fuelNotes').value = entry.notes;
            setHidden('fuelCancel', false);
            $('fuelForm').classList.add('edited');
            renderFuel();
        } else if (del && confirm(t('common.confirmDelete'))) {
            store.deleteFuel(del.dataset.delFuel);
            resetFuelForm();
            refresh();
            toast(t('common.deleted'));
        }
    });

    // ── Mantenimiento ────────────────────────────────────────
    const maintTypeLabel = (key) => t(`maint.type.${MAINTENANCE_TYPES.includes(key) ? key : 'other'}`);

    function resetMaintForm() {
        editingMaint = null;
        const now = localDateTime();
        $('maintDate').value = now.date;
        $('maintTime').value = now.time;
        $('maintKm').value = currentKm().km ?? '';
        $('maintType').value = 'oil';
        $('maintInterval').value = '';
        $('maintAlert').checked = false;
        $('maintNotes').value = '';
        setHidden('maintCancel', true);
        $('maintForm')?.classList.remove('edited');
    }

    $('maintUseKm')?.addEventListener('click', () => { $('maintKm').value = currentKm().km ?? ''; });

    function renderMaint() {
        const list = store.maintenance(activeId() || '__none__');
        const curKm = currentKm().km ?? 0;
        $('maintList').innerHTML = list.length ? list.map(e => {
            const st = maintenanceStatus(e, curKm);
            const badgeCls = st.state === 'due' ? 'due' : st.state === 'soon' ? 'soon' : st.state === 'ok' ? 'ok' : 'na';
            const badgeText = st.state === 'due' ? t('maint.status.due')
                : st.state === 'soon' ? t('maint.status.soon')
                : st.state === 'ok' ? t('maint.status.ok')
                : t('maint.status.na');
            const detail = st.state === 'due' ? t('maint.overdue', { n: fmtNum(st.overdueKm, 0) })
                : st.state === 'soon' || st.state === 'ok' ? t('maint.dueIn', { n: fmtNum(st.leftKm, 0) })
                : '';
            const due = st.dueKm ? `${t('maint.dueKm')} ${fmtNum(st.dueKm, 0)} km` : '';
            return `<article class="fuel-item${editingMaint === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(when(e))} · ${esc(maintTypeLabel(e.type))}</strong>
                <small>${esc(fmtNum(e.km, 0))} km${e.durationKm ? ` · ${esc(t('maint.interval'))}: ${esc(fmtNum(e.durationKm, 0))} km` : ''}${due ? ` · ${esc(due)}` : ''}</small>
                ${detail ? `<small>${esc(detail)}</small>` : ''}
                ${e.notes ? `<small>${esc(e.notes)}</small>` : ''}</div>
              <span class="maint-badge ${badgeCls}">${esc(badgeText)}</span>
              <button type="button" class="btn ghost" data-edit-maint="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-maint="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`;
        }).join('') : `<p class="empty">${esc(t('maint.noData'))}</p>`;
    }

    function renderProfileMaintSummary() {
        const box = $('profileMaintSummary');
        if (!box) return;
        const list = store.maintenance(activeId() || '__none__');
        const curKm = currentKm().km ?? 0;
        const pending = list
            .map(e => ({ e, st: maintenanceStatus(e, curKm) }))
            .filter(x => x.st.state === 'due' || x.st.state === 'soon')
            .sort((a, b) => (a.st.leftKm ?? 999999) - (b.st.leftKm ?? 999999));
        box.innerHTML = pending.length ? pending.map(({ e, st }) => {
            const badgeCls = st.state === 'due' ? 'due' : 'soon';
            const badgeText = st.state === 'due' ? t('maint.status.due') : t('maint.status.soon');
            const detail = st.state === 'due' ? t('maint.overdue', { n: fmtNum(st.overdueKm, 0) }) : t('maint.dueIn', { n: fmtNum(st.leftKm, 0) });
            return `<article class="fuel-item">
              <div class="info"><strong>${esc(maintTypeLabel(e.type))}</strong>
                <small>${esc(t('maint.dueKm'))} ${esc(fmtNum(st.dueKm, 0))} km · ${esc(detail)}</small></div>
              <span class="maint-badge ${badgeCls}">${esc(badgeText)}</span>
            </article>`;
        }).join('') : `<p class="empty">${esc(t('profile.maintOk'))}</p>`;
    }

    function checkMaintenanceAlerts() {
        const p = profile();
        if (!p) return;
        const curKm = currentKm().km ?? 0;
        const entries = store.maintenance(p.id).map(e => ({ e, st: maintenanceStatus(e, curKm) }));
        const due = entries.filter(x => x.st.state === 'due');
        for (const { e, st } of entries) {
            if (st.state !== 'due') document.getElementById(`alert-maint-${e.id}`)?.remove();
        }
        for (const { e, st } of due) {
            const key = `${p.id}:${e.id}:${st.dueKm}`;
            if (notifiedMaint.has(key)) continue;
            notifiedMaint.add(key);
            const type = maintTypeLabel(e.type);
            pushAlert({
                id: `maint-${e.id}`,
                severity: 'warning',
                title: t('maint.systemAlertTitle', { name: type }),
                message: t('maint.systemAlertBody', { vehicle: p.name, type, n: fmtNum(st.overdueKm, 0), due: fmtNum(st.dueKm, 0) }),
            });
        }
    }

    $('maintForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const durationRaw = $('maintInterval').value;
        const durationKm = durationRaw === '' ? null : toNumber(durationRaw);
        const alertEnabled = $('maintAlert').checked;
        if (alertEnabled && !(durationKm > 0)) {
            toast(t('maint.alertNeedsInterval'));
            return;
        }
        const existing = editingMaint ? (store.read().maintenance || []).find(e => e.id === editingMaint) : null;
        const data = {
            id: editingMaint || newId('mnt'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('maintDate').value,
            time: $('maintTime').value,
            km: toNumber($('maintKm').value, 0),
            type: $('maintType').value,
            durationKm: durationKm > 0 ? Math.round(durationKm) : null,
            alertEnabled,
            notes: $('maintNotes').value.trim(),
        };
        try {
            store.saveMaintenance(data);
            resetMaintForm();
            refresh();
            toast(t('maint.saved'));
            onLog(`Mantenimiento guardado: ${maintTypeLabel(data.type)}`);
        } catch (err) { toast(err.message); }
    });
    $('maintCancel')?.addEventListener('click', resetMaintForm);
    $('maintList')?.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-edit-maint]');
        const del = e.target.closest('[data-del-maint]');
        if (edit) {
            const entry = (store.read().maintenance || []).find(x => x.id === edit.dataset.editMaint);
            if (!entry) return;
            editingMaint = entry.id;
            $('maintDate').value = entry.date;
            $('maintTime').value = entry.time;
            $('maintKm').value = entry.km;
            $('maintType').value = MAINTENANCE_TYPES.includes(entry.type) ? entry.type : 'other';
            $('maintInterval').value = entry.durationKm ?? '';
            $('maintAlert').checked = !!entry.alertEnabled;
            $('maintNotes').value = entry.notes || '';
            setHidden('maintCancel', false);
            $('maintForm')?.classList.add('edited');
            renderMaint();
        } else if (del && confirm(t('common.confirmDelete'))) {
            store.deleteMaintenance(del.dataset.delMaint);
            resetMaintForm();
            refresh();
            toast(t('common.deleted'));
        }
    });

    // ── Métricas, gauge y gráfica histórica ──────────────────
    function metricCard(label, value, hint) {
        return `<div class="tile"><div class="name"><span class="lbl">${esc(label)}</span></div>
            <div class="value">${esc(value)}</div><div class="mm">${esc(hint)}</div></div>`;
    }

    function renderMetrics() {
        const box = $('fuelMetrics');
        if (!box) return;
        if (!metrics.count) { box.innerHTML = `<p class="empty">${esc(t('fuel.noMetrics'))}</p>`; return; }
        const avg = t('fuel.avg'), last = t('fuel.last');
        box.innerHTML = [
            metricCard(t('fuel.kmPerGal'), fmtNum(metrics.kmPerGal, 1), avg),
            metricCard(t('fuel.costPerKm', { cur: cur() }), fmtNum(metrics.costPerKm, 2), avg),
            metricCard(t('fuel.kmPerGal'), fmtNum(metrics.latestKmPerGal, 1), last),
            metricCard(t('fuel.costPerKm', { cur: cur() }), fmtNum(metrics.latestCostPerKm, 2), last),
        ].join('');
    }

    function renderGauges() {
        const economy = metrics.kmPerGal ?? metrics.latestKmPerGal;
        historyGauge.update({ value: economy, min: 0, max: gaugeMax(economy), unit: t('fuel.kmPerGal'), label: t('fuel.avg') });
        setText('fuelHistoryInfo', t('fuel.historyInfo', { n: metrics.count, s: metrics.segments.length }));
        const rows = metrics.latest ? [
            [t('fuel.last'), `${fmtNum(metrics.latest.kmPerGal, 1)} ${t('fuel.kmPerGal')}`],
            [t('fuel.distance'), `${fmtNum(metrics.latest.distanceKm, 0)} km`],
            [t('fuel.effectiveGal'), `${fmtNum(metrics.latest.effectiveGallons, 2)} gal`],
            [t('fuel.paid'), money(metrics.latest.totalPaid ?? metrics.latest.pricePerGallon * metrics.latest.gallons)],
        ] : [];
        $('fuelHistoryDetails').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    }

    function drawHistory() {
        const canvas = $('fuelHistoryChart');
        const empty = $('fuelHistoryEmpty');
        if (empty) empty.hidden = metrics.segments.length > 0;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !metrics.segments.length) return;
        const dpr = window.devicePixelRatio || 1;
        const w = rect.width, h = rect.height;
        canvas.width = Math.max(1, Math.round(w * dpr));
        canvas.height = Math.max(1, Math.round(h * dpr));
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const pts = metrics.segments.filter(s => s.kmPerGal > 0);
        if (!pts.length) return;
        const values = pts.map(p => p.kmPerGal);
        const min = Math.max(0, Math.min(...values) * 0.8);
        const max = Math.max(...values) * 1.1 || 1;
        const span = (max - min) || 1;
        const pad = { l: 8, r: 8, t: 10, b: 16 };
        const iw = Math.max(1, w - pad.l - pad.r);
        const ih = Math.max(1, h - pad.t - pad.b);
        const xAt = (i) => pad.l + (pts.length === 1 ? iw / 2 : iw * i / (pts.length - 1));
        const yAt = (v) => pad.t + ih * (1 - (clamp(v, min, max) - min) / span);

        const style = getComputedStyle(document.documentElement);
        const border = style.getPropertyValue('--border').trim() || '#ccc';
        ctx.strokeStyle = border;
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i <= 3; i++) {
            const y = pad.t + ih * i / 3;
            ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;

        const accent = style.getPropertyValue('--accent').trim() || '#0284c7';
        ctx.strokeStyle = accent;
        ctx.fillStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        pts.forEach((p, i) => {
            const x = xAt(i), y = yAt(p.kmPerGal);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        pts.forEach((p, i) => {
            ctx.beginPath();
            ctx.arc(xAt(i), yAt(p.kmPerGal), 3, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillStyle = style.getPropertyValue('--muted').trim() || '#666';
        ctx.fillText(fmtNum(min, 0), pad.l, h - 3);
        ctx.textAlign = 'right';
        ctx.fillText(fmtNum(max, 0), w - pad.r, h - 3);
        ctx.textAlign = 'left';
    }

    function onLive(nextSample) {
        if (nextSample) sample = nextSample;
        if (!sample) {
            liveGauge.update({ value: null, max: 60, unit: t('fuel.kmPerGal'), label: t('fuel.avg') });
            setText('fuelLiveInfo', t('fuel.liveWaiting'));
            $('fuelLiveDetails').innerHTML = '';
            return;
        }
        const est = liveFuelEstimate(sample, metrics);
        const reasons = {
            'no-history': 'fuel.liveNoHistory',
            stopped: 'fuel.liveStopped',
            'fuel-cut': 'fuel.liveFuelCut',
            idle: 'fuel.liveIdle',
        };
        setText('fuelLiveInfo', reasons[est.reason] ? t(reasons[est.reason])
            : `${fmtNum(est.speed, 0)} km/h · ${fmtNum(est.throttle, 0)} % · ×${fmtNum(est.factor, 2)}`);
        liveGauge.update({ value: est.kmPerGal, min: 0, max: gaugeMax(est.kmPerGal ?? metrics.kmPerGal), unit: t('fuel.kmPerGal'), label: t('fuel.avg') });
        const rows = [
            [t('fuel.avg'), `${fmtNum(metrics.kmPerGal, 1)} ${t('fuel.kmPerGal')}`],
            [t('live.speedEcu'), est.speed != null ? `${fmtNum(est.speed, 0)} km/h` : '—'],
            [t('fuel.costPerKm', { cur: cur() }), fmtNum(est.costPerKm, 2)],
        ];
        $('fuelLiveDetails').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    }

    // ── Exportación de todo lo guardado para el vehículo ──────
    async function exportVehicle(format) {
        const p = profile();
        if (!p) { toast(t('fuel.noProfiles')); return; }
        const btn = $(format === 'html' ? 'exportHtml' : 'exportJson');
        if (btn) btn.disabled = true;
        setText('exportInfo', t('profile.exportBuilding'));
        try {
            const report = await buildVehicleReport({ store, client, trips: getTrips(), profileId: p.id });
            const html = format === 'html';
            downloadBlob(html ? report.html : report.json, `${report.filenameBase}.${html ? 'html' : 'json'}`,
                html ? 'text/html;charset=utf-8' : 'application/json;charset=utf-8');
            setText('exportInfo', t('profile.exportDone', { n: report.recordings.length }));
            onLog(`Exportado ${p.name} (${format.toUpperCase()})`);
        } catch (err) {
            setText('exportInfo', t('profile.exportError'));
            toast(err.message);
        } finally { if (btn) btn.disabled = false; }
    }
    $('exportJson')?.addEventListener('click', () => exportVehicle('json'));
    $('exportHtml')?.addEventListener('click', () => exportVehicle('html'));

    function refresh() {
        $('fuelCurrency').value = cur();
        computeMetrics();
        renderProfiles();
        renderManualKm();
        renderFuel();
        renderMaint();
        renderProfileMaintSummary();
        renderMetrics();
        renderGauges();
        drawHistory();
        checkMaintenanceAlerts();
        onLive(sample);
    }

    const resetAll = () => { syncProfileForm(); resetKmForm(); resetFuelForm(); resetMaintForm(); refresh(); };
    onLang(resetAll);
    document.querySelector('.tabs button[data-tab="charts"]')?.addEventListener('click', drawHistory);
    window.addEventListener('resize', drawHistory);
    window.addEventListener('storage', (e) => { if (e.key === FUEL_KEY) resetAll(); });

    resetAll();
    return {
        store, onLive, refresh,
        get metrics() { return metrics; },
        get currentKm() { return currentKm(); },
        get lang() { return getLang(); },
        get currentVehicle() { const p = profile(); return p ? { id: p.id, name: p.name } : null; },
        recordDtcs(result) {
            if (!result || !activeId()) return;
            store.saveDtc({ profileId: activeId(), createdAt: result.t || Date.now(), source: result.source || '', dtcs: result.dtcs || [], errors: result.errors || [] });
        },
        recordEcu(info) {
            if (!info || !activeId()) return;
            store.saveEcu({ profileId: activeId(), createdAt: info.t || Date.now(), profile: info.profile || null, entries: info.entries || [] });
        },
        recordTrip(tripId) { if (tripId && activeId()) store.saveTripLink(activeId(), tripId); },
    };
}
