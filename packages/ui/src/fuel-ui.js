/**
 * Paneles «Perfil» y «Combustible» de la UI compartida.
 *
 * El perfil guarda los datos del vehículo y permite ajustar el kilometraje a
 * mano (con historial). El kilometraje vigente es el más reciente entre la
 * última tanqueada y esos ajustes manuales; si no hay ninguno, se usa el
 * kilometraje inicial.
 *
 * El panel de Combustible muestra solo información: métricas, consumo según
 * tanqueos, la gráfica de consumo y el historial. El alta de un tanqueo vive en
 * un modal (registrar tanqueos es algo puntual, y con el formulario fuera el
 * panel queda limpio). La moneda es un ajuste global y está en Perfil › Unidades.
 */
import { getLang, onLang, t } from './i18n.js';
import { EXPENSE_CATEGORIES, FuelStore, FUEL_KEY, newId } from './fuel-store.js';
import {
    clamp, deriveFuelFields, entryTimestamp, fuelMetrics, isFullTank, latestEffectiveKm,
    localDateTime, maintenanceCost, maintenanceStatus, odometerAt, round, toNumber,
} from './fuel-model.js';
import { dateTime, day } from './time-format.js';
import {
    consumptionFromKmPerUsGallon, consumptionLabelKey, consumptionUnitFor,
    fromKm, fromUsGallons, KM_PER_MILE, priceFromUsGallon, priceToUsGallon,
    shortUnitLabel, toKm, toUsGallons,
} from './units.js';
import { buildBackup, buildVehicleReport, downloadBlob } from './profile-export.js';
import { importDocument, parseImportText } from './profile-import.js';
import { DEFAULT_PAGE_SIZE, paginate, renderPager } from './pagination.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtNum(value, decimals = 1) {
    const n = toNumber(value);
    if (n == null) return '—';
    return n.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

/** Diálogo nativo; si el navegador no lo tiene, se abre como bloque visible. */
function openDialog(id) {
    const dlg = $(id);
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
}

function closeDialog(id) {
    const dlg = $(id);
    if (!dlg) return;
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
}

function gaugeMax(value) {
    const n = toNumber(value) || 0;
    return Math.max(20, Math.ceil(n * 1.25 / 10) * 10);
}

/** Gauge circular reutilizable en los paneles de consumo. */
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
        update({ value, min = 0, max = 100, unit = '', label = '', invert = false } = {}) {
            const n = toNumber(value);
            const span = (max - min) || 1;
            const pct = n == null ? 0 : clamp((n - min) / span * 100, 0, 100);
            // En L/100 km un valor bajo es bueno, así que el color se invierte.
            const colorPct = invert ? 100 - pct : pct;
            el.style.setProperty('--pct', String(round(pct, 1)));
            el.style.setProperty('--gauge-color', n == null || colorPct < 30 ? 'var(--bad)' : colorPct < 60 ? 'var(--warn)' : 'var(--ok)');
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
    $('fuelLiveGauge')?.appendChild(liveGauge.el);

    let editingProfile = null;
    let editingKm = null;
    let editingFuel = null;
    let editingExpense = null;
    let editingMaint = null;
    let editingFuelType = null;
    let editingMaintType = null;
    let touchedFuel = new Set();
    const notifiedMaint = new Set();
    let sample = getLiveSample() || null;
    let metrics = fuelMetrics([]);
    // Paginación del historial de tanqueos (20 por página, como las demás listas).
    let fuelPage = 1;
    let fuelPageSize = DEFAULT_PAGE_SIZE;

    const activeId = () => store.activeProfileId;
    const profile = () => store.profile(activeId());
    const cur = () => store.currency || 'USD';
    const settings = () => store.settings;
    const distanceUnit = () => settings().distanceUnit || 'km';
    const volumeUnit = () => settings().volumeUnit || 'gal_us';
    // La unidad de consumo se deriva de distancia + volumen: no hay selector.
    const consumptionUnit = () => consumptionUnitFor(distanceUnit(), volumeUnit());
    const consumptionLabel = () => t(consumptionLabelKey(consumptionUnit()));
    const consumptionInverted = () => consumptionUnit() === 'l_100km';
    // Etiquetas cortas para mostrar junto a los valores (km, mi, L, gal US…).
    const distanceShort = () => shortUnitLabel(distanceUnit());
    const volumeShort = () => shortUnitLabel(volumeUnit());
    const fmtDistance = (km, decimals = 0) => {
        const value = fromKm(km, distanceUnit());
        return value == null ? '—' : `${fmtNum(value, decimals)} ${distanceShort()}`;
    };
    const fmtVolume = (usGallons, decimals = 2) => {
        const value = fromUsGallons(usGallons, volumeUnit());
        return value == null ? '—' : `${fmtNum(value, decimals)} ${volumeShort()}`;
    };
    const fmtPrice = (pricePerUsGallon, decimals = 2) => {
        const value = priceFromUsGallon(pricePerUsGallon, volumeUnit());
        return value == null ? '—' : `${cur()} ${fmtNum(value, decimals)}/${volumeShort()}`;
    };
    const consumptionValue = (kmPerUsGallon, decimals = 1) => {
        const value = consumptionFromKmPerUsGallon(kmPerUsGallon, consumptionUnit());
        return value == null ? '—' : fmtNum(value, decimals);
    };
    const costPerDistanceValue = (costPerKm, decimals = 2) => {
        const n = toNumber(costPerKm);
        if (n == null) return '—';
        return fmtNum(distanceUnit() === 'mi' ? n * KM_PER_MILE : n, decimals);
    };
    const fmtConsumption = (kmPerUsGallon, decimals = 1) =>
        `${consumptionValue(kmPerUsGallon, decimals)} ${consumptionLabel()}`;
    const fmtCostPerDistance = (costPerKm, decimals = 2) =>
        `${cur()} ${costPerDistanceValue(costPerKm, decimals)}/${distanceShort()}`;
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
    const i18nOr = (key, fallback) => {
        const value = t(key);
        return value === key ? fallback : value;
    };
    const fuelTypeLabel = (code, catalogs = store.fuelTypes()) => {
        const item = catalogs.find(x => x.code === code) || store.fuelType(code);
        if (item?.customName && item.name) return item.name;
        return i18nOr(`fuel.type.${item?.code || code || 'gasoline'}`, item?.name || code || '—');
    };
    const typeLabel = (code) => fuelTypeLabel(code);
    const maintTypeLabel = (code, catalogs = store.maintenanceTypes()) => {
        const item = catalogs.find(x => x.code === code) || store.maintenanceType(code);
        if (item?.customName && item.name) return item.name;
        return i18nOr(`maint.type.${item?.code || code || 'other'}`, item?.name || code || '—');
    };
    const categoryLabel = (code) => i18nOr(`maint.category.${code}`, code);
    const expenseLabel = (code) => i18nOr(`expense.category.${code}`, code);
    const when = (e) => `${e.date || ''} ${e.time || ''}`.trim() || dateTime(entryTimestamp(e));
    const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    const setHidden = (id, hidden) => { const el = $(id); if (el) el.hidden = hidden; };
    const fillSelect = (id, items, selected, labelFn) => {
        const sel = $(id);
        if (!sel) return;
        sel.innerHTML = items.map(item => {
            const value = typeof item === 'string' ? item : item.code;
            return `<option value="${esc(value)}">${esc(labelFn(item))}</option>`;
        }).join('');
        if (selected != null && items.some(item => (typeof item === 'string' ? item : item.code) === selected)) {
            sel.value = selected;
        }
    };
    function renderUnits() {
        const s = settings();
        for (const [id, value] of [
            ['setDistanceUnit', s.distanceUnit], ['setVolumeUnit', s.volumeUnit],
        ]) { const el = $(id); if (el) el.value = value; }
        const curInput = $('setCurrency');
        if (curInput && curInput.value !== cur()) curInput.value = cur();
        setText('pfTankUnit', volumeShort());
        setText('pfInitialKmUnit', distanceShort());
        setText('kmValueUnit', distanceShort());
        setText('fuelKmUnit', distanceShort());
        setText('fuelGallonsUnit', volumeShort());
        setText('fuelPriceUnit', `${cur()}/${volumeShort()}`);
        setText('maintKmUnit', distanceShort());
        setText('maintIntervalUnit', distanceShort());
        setText('maintCostUnit', cur());
        setText('maintCostUnit2', cur());
        setText('maintCostUnit3', cur());
        setText('expenseAmountUnit', cur());
    }

    function computeMetrics() {
        const id = activeId();
        metrics = fuelMetrics(store.fuelLogs(id || '__none__'), { odometerEntries: store.odometer(id || '__none__') });
        return metrics;
    }

    // ── Perfiles ─────────────────────────────────────────────
    function renderFuelTypeOptions(selected) {
        fillSelect('pfFuelType', store.fuelTypes({ includeInactive: false }), selected,
            item => fuelTypeLabel(item.code));
    }

    function renderFuelEntryTypeOptions(selected) {
        fillSelect('fuelType', store.fuelTypes({ includeInactive: false }), selected,
            item => fuelTypeLabel(item.code));
    }

    function renderMaintTypeOptions(selected) {
        fillSelect('maintType', store.maintenanceTypes({ includeInactive: false }), selected,
            item => maintTypeLabel(item.code));
    }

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
            ? `${p.name} · ${fmtDistance(now.km, 0)} · ${typeLabel(p.fuelType)}`
            : t('fuel.chooseProfile');
        setText('profileProfileInfo', info);
        setText('fuelProfileInfo', info);
        setText('maintProfileInfo', info);
        const none = !profiles.length;
        for (const id of ['kmSave', 'fuelSave', 'expenseSave', 'maintSave', 'exportJson', 'exportHtml', 'exportBackup']) { const b = $(id); if (b) b.disabled = none; }
        if (none) setText('exportInfo', t('fuel.chooseProfile'));
    }

    function fillProfileForm(p) {
        editingProfile = p?.id || null;
        renderFuelTypeOptions(p?.fuelType || store.fuelTypes({ includeInactive: false })[0]?.code || 'gasoline');
        $('pfName').value = p?.name || '';
        $('pfTank').value = p ? (fromUsGallons(p.tankCapacity, volumeUnit()) ?? '') : '';
        $('pfInitialKm').value = p ? (fromKm(p.initialKm, distanceUnit()) ?? '') : '';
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
        const tankCapacity = toUsGallons($('pfTank').value, volumeUnit());
        const initialKm = existing ? existing.initialKm : toKm($('pfInitialKm').value, distanceUnit());
        const data = {
            id: editingProfile || newId('veh'),
            createdAt: existing?.createdAt,
            name: $('pfName').value.trim(),
            fuelType: $('pfFuelType').value,
            tankCapacity,
            initialKm,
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
        resetExpenseForm();
        resetMaintForm();
        refresh();
        toast(t('fuel.profileDeleted'));
    });
    $('profileSwitchProfile')?.addEventListener('click', () => {
        fillProfileForm(profile());
    });

    for (const id of ['profileProfile', 'fuelProfile', 'maintProfile']) {
        $(id)?.addEventListener('change', (e) => {
            store.setActiveProfile(e.target.value || null);
            syncProfileForm();
            onVehicleChange(profile());
            resetKmForm();
            resetFuelForm();
            resetExpenseForm();
            resetMaintForm();
            refresh();
            onLive(sample);
        });
    }
    // La moneda vive en Ajustes (Unidades), no junto al selector de vehículo:
    // es un ajuste global de la app, no del panel de Combustible.
    $('setCurrency')?.addEventListener('change', (e) => {
        store.setCurrency(e.target.value);
        e.target.value = cur();
        refresh();
        onLive(sample);
    });
    for (const [id, key] of [
        ['setDistanceUnit', 'distanceUnit'],
        ['setVolumeUnit', 'volumeUnit'],
    ]) {
        $(id)?.addEventListener('change', (e) => {
            store.setSettings({ [key]: e.target.value });
            syncProfileForm();
            resetKmForm();
            resetFuelForm();
            resetExpenseForm();
            resetMaintForm();
            refresh();
            onLive(sample);
        });
    }

    // ── Kilometraje manual (inside Perfil) ───────────────────
    function resetKmForm() {
        const now = localDateTime();
        editingKm = null;
        $('kmDate').value = now.date;
        $('kmTime').value = now.time;
        $('kmValue').value = fromKm(currentKm().km, distanceUnit()) ?? '';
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
        $('latestKm').innerHTML = `<span class="big">${esc(fmtNum(fromKm(current.km, distanceUnit()), 0))}<small>${esc(distanceShort())}</small></span>
            <span class="when">${esc(t(sourceKey))}${current.t ? ` · ${esc(when(current.entry))}` : ''}</span>`;
        setText('latestKmSource', t(sourceKey));

        const list = store.odometer(activeId() || '__none__');
        $('kmList').innerHTML = list.length ? list.map(e => `
            <article class="fuel-item${editingKm === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(fmtDistance(e.km, 0))}</strong>
                <small>${esc(when(e))}${e.notes ? ` · ${esc(e.notes)}` : ''}</small></div>
              <button type="button" class="btn ghost" data-edit-km="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-km="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`).join('') : `<p class="empty">${esc(t('profile.noData'))}</p>`;
    }

    $('kmForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const existing = editingKm ? store.odometer().find(e => e.id === editingKm) : null;
        const km = toKm($('kmValue').value, distanceUnit());
        const data = {
            id: editingKm || newId('odo'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('kmDate').value,
            time: $('kmTime').value,
            km,
            notes: $('kmNotes').value.trim(),
        };
        try {
            store.saveOdometer(data);
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Kilometraje guardado: ${fmtDistance(data.km, 0)}`);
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
            $('kmValue').value = fromKm(entry.km, distanceUnit()) ?? '';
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
    // El km se autorrellena solo con la fecha de hoy: si el usuario cambia la
    // fecha a una factura vieja, el km actual sería un dato falso, así que se
    // vacía (salvo que lo haya escrito a mano) y se ofrece el km estimado del
    // odómetro más cercano a esa fecha.
    let kmAutoFilled = false;

    function fillKmFromCurrent() {
        $('fuelKm').value = fromKm(currentKm().km, distanceUnit()) ?? '';
        kmAutoFilled = $('fuelKm').value !== '';
    }

    function updateKmEstimate() {
        const btn = $('fuelUseEstimate');
        if (!btn) return;
        const typed = $('fuelKm').value.trim() !== '';
        const at = entryTimestamp({ date: $('fuelDate').value, time: $('fuelTime').value || '00:00' });
        // Ventana amplia (30 días) porque las facturas atrasadas suelen ser de
        // días anteriores; sin odómetro cerca, no se sugiere nada.
        const estimate = odometerAt(store.odometer(activeId() || '__none__'), at, 30 * 24 * 3600 * 1000);
        if (!typed && estimate) {
            btn.hidden = false;
            btn.textContent = t('fuel.useEstimateKm', { km: fmtDistance(estimate, 0) });
            btn.onclick = () => {
                $('fuelKm').value = fromKm(estimate, distanceUnit()) ?? '';
                kmAutoFilled = false;
                updateKmEstimate();
            };
        } else {
            btn.hidden = true;
            btn.onclick = null;
        }
    }

    $('fuelKm')?.addEventListener('input', () => { kmAutoFilled = false; updateKmEstimate(); });
    $('fuelDate')?.addEventListener('change', () => {
        // Al moverse a una fecha distinta de hoy, un km autorrellenado sería
        // información falsa: se vacía y se pasa a la sugerencia.
        const today = localDateTime().date;
        if ($('fuelDate').value !== today && kmAutoFilled) {
            $('fuelKm').value = '';
            kmAutoFilled = false;
        }
        updateKmEstimate();
    });
    $('fuelTime')?.addEventListener('change', updateKmEstimate);

    function resetFuelForm() {
        const now = localDateTime();
        const latest = metrics.latestPricePerGallon ?? store.fuelLogs(activeId() || '__none__')[0]?.pricePerGallon;
        const displayPrice = latest != null ? priceFromUsGallon(latest, volumeUnit()) : null;
        editingFuel = null;
        touchedFuel = new Set();
        $('fuelDate').value = now.date;
        $('fuelTime').value = now.time;
        fillKmFromCurrent();
        $('fuelTotal').value = '';
        $('fuelGallons').value = '';
        $('fuelPrice').value = displayPrice != null ? fmtNum(displayPrice, 3) : '';
        renderFuelEntryTypeOptions(profile()?.fuelType);
        $('fuelFull').checked = false;
        $('fuelNotes').value = '';
        setHidden('fuelCancel', true);
        $('fuelForm').classList.remove('edited');
        updateKmEstimate();
    }

    $('fuelUseKm')?.addEventListener('click', () => { fillKmFromCurrent(); updateKmEstimate(); });

    function autoFuel(source) {
        touchedFuel.add(source);
        const derived = deriveFuelFields({
            totalPaid: touchedFuel.has('total') ? $('fuelTotal').value : null,
            gallons: touchedFuel.has('gallons') ? $('fuelGallons').value : null,
            pricePerGallon: touchedFuel.has('price') ? $('fuelPrice').value : null,
        });
        if (!touchedFuel.has('total') && derived.totalPaid != null) $('fuelTotal').value = fmtNum(derived.totalPaid, 2);
        // Galones con 3 decimales: es la precisión que marcan los surtidores
        // (Ecuador y varios países de la región).
        if (!touchedFuel.has('gallons') && derived.gallons != null) $('fuelGallons').value = fmtNum(derived.gallons, 3);
        if (!touchedFuel.has('price') && derived.pricePerGallon != null) $('fuelPrice').value = fmtNum(derived.pricePerGallon, 3);
    }
    for (const [id, key] of [['fuelTotal', 'total'], ['fuelGallons', 'gallons'], ['fuelPrice', 'price']]) {
        $(id)?.addEventListener('input', () => autoFuel(key));
    }

    function renderFuel() {
        const list = store.fuelLogs(activeId() || '__none__');
        const byId = new Map(metrics.segments.map(s => [s.to.id, s]));
        const page = paginate(list, fuelPage, fuelPageSize);
        fuelPage = page.page;
        $('fuelList').innerHTML = list.length ? page.items.map(e => {
            const seg = byId.get(e.id);
            const economy = seg ? fmtConsumption(seg.kmPerGal, 1) : '';
            return `<article class="fuel-item${editingFuel === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(when(e))} · ${esc(fmtDistance(e.km, 0))}</strong>
                <small>${esc(fmtVolume(e.gallons, 3))} · ${esc(money(e.totalPaid))} · ${esc(fmtPrice(e.pricePerGallon, 3))} · ${esc(typeLabel(e.fuelType))} · ${esc(t(isFullTank(e) ? 'fuel.fullTankShort' : 'fuel.partialShort'))}</small>
                ${economy ? `<small>${esc(economy)}${seg.costPerKm != null ? ` · ${esc(fmtCostPerDistance(seg.costPerKm, 2))}` : ''}</small>` : ''}
                ${e.notes ? `<small>${esc(e.notes)}</small>` : ''}</div>
              <button type="button" class="btn ghost" data-edit-fuel="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-fuel="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`;
        }).join('') : `<p class="empty">${esc(t('fuel.noMetrics'))}</p>`;
        renderPager($('fuelPager'), page, {
            onPage: (n) => { fuelPage = n; renderFuel(); },
            onSize: (n) => { fuelPageSize = n; fuelPage = 1; renderFuel(); },
        });
    }

    $('fuelForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const derived = deriveFuelFields({
            totalPaid: $('fuelTotal').value,
            gallons: $('fuelGallons').value,
            pricePerGallon: $('fuelPrice').value,
        });
        const gallons = derived.gallons != null ? toUsGallons(derived.gallons, volumeUnit()) : null;
        const pricePerGallon = derived.pricePerGallon != null ? priceToUsGallon(derived.pricePerGallon, volumeUnit()) : null;
        if (!(gallons > 0) || derived.totalPaid == null || derived.totalPaid < 0) {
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
            km: toKm($('fuelKm').value, distanceUnit()),
            gallons,
            totalPaid: derived.totalPaid,
            pricePerGallon: pricePerGallon ?? 0,
            fuelType: $('fuelType').value,
            fullTank: $('fuelFull').checked,
            notes: $('fuelNotes').value.trim(),
        };
        try {
            store.saveFuel(data);
            resetKmForm();
            resetFuelForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Tanqueo guardado: ${fmtVolume(data.gallons, 3)}`);
            closeDialog('fuelDialog');   // el panel vuelve a verse limpio
        } catch (err) { toast(err.message); }
    });
    // Alta/edición de un tanqueo en un modal: el panel se queda con la información.
    $('fuelOpen')?.addEventListener('click', () => {
        resetFuelForm();
        openDialog('fuelDialog');
    });
    $('fuelCancel')?.addEventListener('click', () => {
        resetFuelForm();
        closeDialog('fuelDialog');
    });
    $('fuelList')?.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-edit-fuel]');
        const del = e.target.closest('[data-del-fuel]');
        if (edit) {
            const entry = store.fuelLogs().find(x => x.id === edit.dataset.editFuel);
            if (!entry) return;
            editingFuel = entry.id;
            touchedFuel = new Set(['total', 'gallons', 'price']);
            kmAutoFilled = false;   // el km cargado es dato real de la entrada
            renderFuelEntryTypeOptions(entry.fuelType);
            $('fuelDate').value = entry.date;
            $('fuelTime').value = entry.time;
            $('fuelKm').value = fromKm(entry.km, distanceUnit()) ?? '';
            $('fuelTotal').value = fmtNum(entry.totalPaid, 2);
            $('fuelGallons').value = fmtNum(fromUsGallons(entry.gallons, volumeUnit()), 3);
            $('fuelPrice').value = fmtNum(priceFromUsGallon(entry.pricePerGallon, volumeUnit()), 3);
            $('fuelType').value = entry.fuelType;
            $('fuelFull').checked = isFullTank(entry);
            $('fuelNotes').value = entry.notes;
            setHidden('fuelCancel', false);
            $('fuelForm').classList.add('edited');
            renderFuel();
            updateKmEstimate();
            openDialog('fuelDialog');   // editar se hace en el mismo modal
        } else if (del && confirm(t('common.confirmDelete'))) {
            store.deleteFuel(del.dataset.delFuel);
            resetFuelForm();
            refresh();
            toast(t('common.deleted'));
        }
    });

    // ── Otros gastos ─────────────────────────────────────────
    // vive en un modal abierto desde Mantenimiento (antes estaba en
    // Combustible como tarjeta más).
    $('expenseOpen')?.addEventListener('click', () => {
        renderExpense();
        $('expenseDialog')?.showModal();
    });
    $('expenseClose')?.addEventListener('click', () => {
        resetExpenseForm();
        $('expenseDialog')?.close();
    });

    function resetExpenseForm() {
        const now = localDateTime();
        editingExpense = null;
        $('expenseDate').value = now.date;
        $('expenseTime').value = now.time;
        $('expenseAmount').value = '';
        $('expenseCategory').value = 'other';
        $('expenseVendor').value = '';
        $('expenseNotes').value = '';
        setHidden('expenseCancel', true);
        $('expenseForm')?.classList.remove('edited');
    }

    function renderExpense() {
        const list = store.expenses(activeId() || '__none__');
        const cat = $('expenseCategory');
        if (cat) {
            const current = cat.value || 'other';
            cat.innerHTML = EXPENSE_CATEGORIES.map(code => `<option value="${esc(code)}">${esc(expenseLabel(code))}</option>`).join('');
            cat.value = EXPENSE_CATEGORIES.includes(current) ? current : 'other';
        }
        const box = $('expenseList');
        if (!box) return;
        box.innerHTML = list.length ? list.map(e => `
            <article class="fuel-item${editingExpense === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(when(e))} · ${esc(money(e.amount))}</strong>
                <small>${esc(expenseLabel(e.category))}${e.vendor ? ` · ${esc(e.vendor)}` : ''}${e.notes ? ` · ${esc(e.notes)}` : ''}</small></div>
              <button type="button" class="btn ghost" data-edit-expense="${esc(e.id)}">${esc(t('common.edit'))}</button>
              <button type="button" class="btn ghost danger-text" data-del-expense="${esc(e.id)}">${esc(t('common.delete'))}</button>
            </article>`).join('') : `<p class="empty">${esc(t('expense.noData'))}</p>`;
    }

    $('expenseForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const amount = toNumber($('expenseAmount').value);
        if (!(amount >= 0) || !$('expenseDate').value) {
            toast(t('expense.amountRequired'));
            return;
        }
        const existing = editingExpense ? store.expenses().find(e => e.id === editingExpense) : null;
        const data = {
            id: editingExpense || newId('exp'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('expenseDate').value,
            time: $('expenseTime').value,
            amount,
            category: $('expenseCategory').value,
            vendor: $('expenseVendor').value.trim(),
            notes: $('expenseNotes').value.trim(),
        };
        try {
            store.saveExpense(data);
            resetExpenseForm();
            refresh();
            toast(t('common.saved'));
            onLog(`Gasto guardado: ${money(amount)}`);
        } catch (err) { toast(err.message); }
    });
    $('expenseCancel')?.addEventListener('click', resetExpenseForm);
    $('expenseList')?.addEventListener('click', (e) => {
        const edit = e.target.closest('[data-edit-expense]');
        const del = e.target.closest('[data-del-expense]');
        if (edit) {
            const entry = store.expenses().find(x => x.id === edit.dataset.editExpense);
            if (!entry) return;
            editingExpense = entry.id;
            $('expenseDate').value = entry.date;
            $('expenseTime').value = entry.time;
            $('expenseAmount').value = entry.amount;
            $('expenseCategory').value = entry.category;
            $('expenseVendor').value = entry.vendor;
            $('expenseNotes').value = entry.notes;
            setHidden('expenseCancel', false);
            $('expenseForm')?.classList.add('edited');
            renderExpense();
        } else if (del && confirm(t('common.confirmDelete'))) {
            store.deleteExpense(del.dataset.delExpense);
            resetExpenseForm();
            refresh();
            toast(t('common.deleted'));
        }
    });

    // ── Mantenimiento ────────────────────────────────────────
    function resetMaintForm() {
        editingMaint = null;
        const now = localDateTime();
        $('maintDate').value = now.date;
        $('maintTime').value = now.time;
        $('maintKm').value = fromKm(currentKm().km, distanceUnit()) ?? '';
        renderMaintTypeOptions(store.maintenanceTypes({ includeInactive: false })[0]?.code || 'oil');
        $('maintInterval').value = '';
        $('maintMonths').value = '';
        $('maintLabor').value = '';
        $('maintParts').value = '';
        $('maintTotal').value = '';
        $('maintAlert').checked = false;
        $('maintNotes').value = '';
        $('maintPartNumber').value = '';
        setHidden('maintCancel', true);
        $('maintForm')?.classList.remove('edited');
    }

    $('maintUseKm')?.addEventListener('click', () => { $('maintKm').value = fromKm(currentKm().km, distanceUnit()) ?? ''; });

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
            const detail = [];
            if (st.overdueKm > 0) detail.push(t('maint.overdueUnit', { n: fmtNum(fromKm(st.overdueKm, distanceUnit()), 0), unit: distanceShort() }));
            else if (st.leftKm != null) detail.push(t('maint.dueInUnit', { n: fmtNum(fromKm(st.leftKm, distanceUnit()), 0), unit: distanceShort() }));
            if (st.overdueDays > 0) detail.push(t('maint.overdueDays', { n: st.overdueDays }));
            else if (st.daysLeft != null) detail.push(t('maint.dueInDays', { n: st.daysLeft }));
            const interval = [];
            if (e.durationKm) interval.push(`${t('maint.interval')}: ${fmtDistance(e.durationKm, 0)}`);
            if (e.intervalMonths) interval.push(t('maint.monthsShort', { n: e.intervalMonths }));
            const due = [];
            if (st.dueKm) due.push(`${t('maint.dueKm')} ${fmtDistance(st.dueKm, 0)}`);
            if (st.dueAt) due.push(`${t('maint.dueAt')} ${day(st.dueAt)}`);
            const cost = maintenanceCost(e);
            return `<article class="fuel-item${editingMaint === e.id ? ' edited' : ''}">
              <div class="info"><strong>${esc(when(e))} · ${esc(maintTypeLabel(e.type))}</strong>
                <small>${esc(fmtDistance(e.km, 0))}${interval.length ? ` · ${esc(interval.join(' · '))}` : ''}${due.length ? ` · ${esc(due.join(' · '))}` : ''}${cost != null ? ` · ${esc(money(cost))}` : ''}${e.partNumber ? ` · ${esc(t('maint.partNumber'))}: ${esc(e.partNumber)}` : ''}</small>
                ${detail.length ? `<small>${esc(detail.join(' · '))}</small>` : ''}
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
        const dueValue = (st) => (st.dueAt ? Number(st.dueAt) : Number.POSITIVE_INFINITY);
        const pending = list
            .map(e => ({ e, st: maintenanceStatus(e, curKm) }))
            .filter(x => x.st.state === 'due' || x.st.state === 'soon')
            .sort((a, b) => dueValue(a.st) - dueValue(b.st)
                || (a.st.leftKm ?? Number.POSITIVE_INFINITY) - (b.st.leftKm ?? Number.POSITIVE_INFINITY));
        box.innerHTML = pending.length ? pending.map(({ e, st }) => {
            const badgeCls = st.state === 'due' ? 'due' : 'soon';
            const badgeText = st.state === 'due' ? t('maint.status.due') : t('maint.status.soon');
            const details = [];
            if (st.dueKm) details.push(`${t('maint.dueKm')} ${fmtDistance(st.dueKm, 0)}`);
            if (st.dueAt) details.push(`${t('maint.dueAt')} ${day(st.dueAt)}`);
            if (st.overdueKm > 0) details.push(t('maint.overdueUnit', { n: fmtNum(fromKm(st.overdueKm, distanceUnit()), 0), unit: distanceShort() }));
            else if (st.leftKm != null) details.push(t('maint.dueInUnit', { n: fmtNum(fromKm(st.leftKm, distanceUnit()), 0), unit: distanceShort() }));
            if (st.overdueDays > 0) details.push(t('maint.overdueDays', { n: st.overdueDays }));
            else if (st.daysLeft != null) details.push(t('maint.dueInDays', { n: st.daysLeft }));
            return `<article class="fuel-item">
              <div class="info"><strong>${esc(maintTypeLabel(e.type))}</strong>
                <small>${esc(details.join(' · '))}</small></div>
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
            const key = `${p.id}:${e.id}:${st.dueKm || ''}:${st.dueAt || ''}`;
            if (notifiedMaint.has(key)) continue;
            notifiedMaint.add(key);
            const type = maintTypeLabel(e.type);
            const overdue = st.overdueKm > 0
                ? t('maint.overdueUnit', { n: fmtNum(fromKm(st.overdueKm, distanceUnit()), 0), unit: distanceShort() })
                : t('maint.overdueDays', { n: st.overdueDays });
            const dueAt = st.dueKm ? fmtDistance(st.dueKm, 0) : day(st.dueAt);
            pushAlert({
                id: `maint-${e.id}`,
                severity: 'warning',
                title: t('maint.systemAlertTitle', { name: type }),
                message: t('maint.systemAlertBody', { vehicle: p.name, type, n: overdue, due: dueAt }),
            });
        }
    }

    $('maintForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!activeId()) { toast(t('fuel.noProfiles')); return; }
        const durationRaw = $('maintInterval').value;
        const durationKm = durationRaw === '' ? null : toKm(durationRaw, distanceUnit());
        const monthsRaw = $('maintMonths').value;
        const intervalMonths = monthsRaw === '' ? null : toNumber(monthsRaw);
        const alertEnabled = $('maintAlert').checked;
        if (alertEnabled && !(durationKm > 0) && !(intervalMonths > 0)) {
            toast(t('maint.alertNeedsInterval'));
            return;
        }
        const moneyOrNull = (id) => {
            const value = $(id)?.value;
            return value === '' || value == null ? null : toNumber(value);
        };
        const textOrNull = (id) => {
            const value = $(id)?.value;
            return value === '' || value == null ? null : value.trim();
        };
        const existing = editingMaint ? (store.read().maintenance || []).find(e => e.id === editingMaint) : null;
        const data = {
            id: editingMaint || newId('mnt'),
            createdAt: existing?.createdAt,
            profileId: activeId(),
            date: $('maintDate').value,
            time: $('maintTime').value,
            km: toKm($('maintKm').value, distanceUnit()),
            type: $('maintType').value,
            durationKm: durationKm > 0 ? Math.round(durationKm) : null,
            intervalMonths: intervalMonths > 0 ? Math.round(intervalMonths) : null,
            laborCost: moneyOrNull('maintLabor'),
            partsCost: moneyOrNull('maintParts'),
            totalCost: moneyOrNull('maintTotal'),
            alertEnabled,
            notes: $('maintNotes').value.trim(),
            partNumber: textOrNull('maintPartNumber'),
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
            renderMaintTypeOptions(entry.type);
            $('maintDate').value = entry.date;
            $('maintTime').value = entry.time;
            $('maintKm').value = fromKm(entry.km, distanceUnit()) ?? '';
            $('maintInterval').value = entry.durationKm ? (fromKm(entry.durationKm, distanceUnit()) ?? '') : '';
            $('maintMonths').value = entry.intervalMonths ?? '';
            $('maintLabor').value = entry.laborCost ?? '';
            $('maintParts').value = entry.partsCost ?? '';
            $('maintTotal').value = entry.totalCost ?? '';
            $('maintAlert').checked = !!entry.alertEnabled;
            $('maintNotes').value = entry.notes || '';
            $('maintPartNumber').value = entry.partNumber || '';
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

    // ── Catálogos editables ──────────────────────────────────
    function renderCatalogs() {
        const fuelBox = $('fuelTypeList');
        const fuelBox2 = $('fuelTypeList2');
        const maintBox = $('maintTypeList');
        const maintBox2 = $('maintTypeList2');
        const html = store.fuelTypes().map(item => `
            <article class="catalog-item${item.active ? '' : ' inactive'}">
              <div class="info"><strong>${esc(fuelTypeLabel(item.code))}</strong><small>${esc(item.code)}</small></div>
              <label class="switch"><input type="checkbox" data-toggle-fuel-type="${esc(item.code)}"${item.active ? ' checked' : ''}><span>${esc(t('catalogs.active'))}</span></label>
              <button type="button" class="btn ghost" data-edit-fuel-type="${esc(item.code)}">${esc(t('common.edit'))}</button>
            </article>`).join('');
        if (fuelBox) fuelBox.innerHTML = html;
        if (fuelBox2) fuelBox2.innerHTML = html;
        const html2 = store.maintenanceTypes().map(item => `
            <article class="catalog-item${item.active ? '' : ' inactive'}">
              <div class="info"><strong>${esc(maintTypeLabel(item.code))}</strong><small>${esc(categoryLabel(item.category))}</small></div>
              <label class="switch"><input type="checkbox" data-toggle-maint-type="${esc(item.code)}"${item.active ? ' checked' : ''}><span>${esc(t('catalogs.active'))}</span></label>
              <button type="button" class="btn ghost" data-edit-maint-type="${esc(item.code)}">${esc(t('common.edit'))}</button>
            </article>`).join('');
        if (maintBox) maintBox.innerHTML = html2;
        if (maintBox2) maintBox2.innerHTML = html2;
    }

    $('fuelTypeForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const name = $('fuelTypeName').value.trim();
        if (!name) { toast(t('catalogs.nameRequired')); return; }
        try {
            store.saveFuelType({ code: editingFuelType, name, customName: !!editingFuelType });
            editingFuelType = null;
            $('fuelTypeName').value = '';
            setHidden('fuelTypeCancel', true);
            refresh();
            toast(t('common.saved'));
        } catch (err) { toast(err.message); }
    });
    $('fuelTypeCancel')?.addEventListener('click', () => {
        editingFuelType = null;
        $('fuelTypeName').value = '';
        setHidden('fuelTypeCancel', true);
    });
    $('fuelTypeList')?.addEventListener('change', (e) => {
        const code = e.target.dataset.toggleFuelType;
        if (!code) return;
        if (profile()?.fuelType === code && !e.target.checked) {
            e.target.checked = true;
            toast(t('catalogs.inUse'));
            return;
        }
        store.setFuelTypeActive(code, e.target.checked);
        refresh();
    });
    $('fuelTypeList')?.addEventListener('click', (e) => {
        const button = e.target.closest('[data-edit-fuel-type]');
        if (!button) return;
        const item = store.fuelType(button.dataset.editFuelType);
        if (!item) return;
        editingFuelType = item.code;
        $('fuelTypeName').value = item.name;
        setHidden('fuelTypeCancel', false);
        $('fuelTypeName').focus();
    });

    $('maintTypeForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const name = $('maintTypeName').value.trim();
        if (!name) { toast(t('catalogs.nameRequired')); return; }
        try {
            store.saveMaintenanceType({
                code: editingMaintType,
                name,
                category: $('maintTypeCategory').value,
                customName: !!editingMaintType,
            });
            editingMaintType = null;
            $('maintTypeName').value = '';
            setHidden('maintTypeCancel', true);
            refresh();
            toast(t('common.saved'));
        } catch (err) { toast(err.message); }
    });
    $('maintTypeCancel')?.addEventListener('click', () => {
        editingMaintType = null;
        $('maintTypeName').value = '';
        setHidden('maintTypeCancel', true);
    });
    $('maintTypeList')?.addEventListener('change', (e) => {
        const code = e.target.dataset.toggleMaintType;
        if (!code) return;
        store.setMaintenanceTypeActive(code, e.target.checked);
        refresh();
    });
    $('maintTypeList')?.addEventListener('click', (e) => {
        const button = e.target.closest('[data-edit-maint-type]');
        if (!button) return;
        const item = store.maintenanceType(button.dataset.editMaintType);
        if (!item) return;
        editingMaintType = item.code;
        $('maintTypeName').value = item.name;
        $('maintTypeCategory').value = item.category;
        setHidden('maintTypeCancel', false);
        $('maintTypeName').focus();
    });

    // ── Catálogos en Ajustes (duplicados) ──────────────────────
    $('fuelTypeForm2')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const name = $('fuelTypeName2').value.trim();
        if (!name) { toast(t('catalogs.nameRequired')); return; }
        try {
            store.saveFuelType({ code: editingFuelType, name, customName: !!editingFuelType });
            editingFuelType = null;
            $('fuelTypeName2').value = '';
            setHidden('fuelTypeCancel2', true);
            refresh();
            toast(t('common.saved'));
        } catch (err) { toast(err.message); }
    });
    $('fuelTypeCancel2')?.addEventListener('click', () => {
        editingFuelType = null;
        $('fuelTypeName2').value = '';
        setHidden('fuelTypeCancel2', true);
    });
    $('fuelTypeList2')?.addEventListener('change', (e) => {
        const code = e.target.dataset.toggleFuelType;
        if (!code) return;
        if (profile()?.fuelType === code && !e.target.checked) {
            e.target.checked = true;
            toast(t('catalogs.inUse'));
            return;
        }
        store.setFuelTypeActive(code, e.target.checked);
        refresh();
    });
    $('fuelTypeList2')?.addEventListener('click', (e) => {
        const button = e.target.closest('[data-edit-fuel-type]');
        if (!button) return;
        const item = store.fuelType(button.dataset.editFuelType);
        if (!item) return;
        editingFuelType = item.code;
        $('fuelTypeName2').value = item.name;
        setHidden('fuelTypeCancel2', false);
        $('fuelTypeName2').focus();
    });

    $('maintTypeForm2')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const name = $('maintTypeName2').value.trim();
        if (!name) { toast(t('catalogs.nameRequired')); return; }
        try {
            store.saveMaintenanceType({
                code: editingMaintType,
                name,
                category: $('maintTypeCategory2').value,
                customName: !!editingMaintType,
            });
            editingMaintType = null;
            $('maintTypeName2').value = '';
            setHidden('maintTypeCancel2', true);
            refresh();
            toast(t('common.saved'));
        } catch (err) { toast(err.message); }
    });
    $('maintTypeCancel2')?.addEventListener('click', () => {
        editingMaintType = null;
        $('maintTypeName2').value = '';
        setHidden('maintTypeCancel2', true);
    });
    $('maintTypeList2')?.addEventListener('change', (e) => {
        const code = e.target.dataset.toggleMaintType;
        if (!code) return;
        store.setMaintenanceTypeActive(code, e.target.checked);
        refresh();
    });
    $('maintTypeList2')?.addEventListener('click', (e) => {
        const button = e.target.closest('[data-edit-maint-type]');
        if (!button) return;
        const item = store.maintenanceType(button.dataset.editMaintType);
        if (!item) return;
        editingMaintType = item.code;
        $('maintTypeName2').value = item.name;
        $('maintTypeCategory2').value = item.category;
        setHidden('maintTypeCancel2', false);
        $('maintTypeName2').focus();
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
        const costLabel = t('fuel.costPerDistance', { cur: cur(), unit: distanceShort() });
        box.innerHTML = [
            metricCard(consumptionLabel(), consumptionValue(metrics.kmPerGal, 1), avg),
            metricCard(costLabel, costPerDistanceValue(metrics.costPerKm, 2), avg),
            metricCard(consumptionLabel(), consumptionValue(metrics.latestKmPerGal, 1), last),
            metricCard(costLabel, costPerDistanceValue(metrics.latestCostPerKm, 2), last),
            metricCard(t('fuel.paidTotal'), money(metrics.totalPaid), t('fuel.historyInfo', { n: metrics.count, s: metrics.segments.length })),
            metricCard(t('fuel.priceGal'), fmtPrice(metrics.latestPricePerGallon, 3), last),
        ].join('');
    }

    function renderGauges() {
        // El gauge y el resumen muestran el PROMEDIO de todos los tramos, que es
        // el dato estable para tomar decisiones; el último tramo se ve en el detalle.
        const economy = consumptionFromKmPerUsGallon(metrics.kmPerGal ?? metrics.latestKmPerGal, consumptionUnit());
        liveGauge.update({
            value: economy,
            min: 0,
            max: gaugeMax(economy),
            unit: consumptionLabel(),
            label: t('fuel.avg'),
            invert: consumptionInverted(),
        });
        setText('fuelChartInfo', t('fuel.historyInfo', { n: metrics.count, s: metrics.segments.length }));
        // El gráfico dibuja los valores en la unidad seleccionada: se rotula
        // para que no quede solo un número sin unidades.
        setText('fuelChartUnit', consumptionLabel());
    }

    function drawHistory() {
        const canvas = $('fuelChart');
        const empty = $('fuelChartEmpty');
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

        const pts = metrics.segments
            .map(s => ({ ...s, display: consumptionFromKmPerUsGallon(s.kmPerGal, consumptionUnit()) }))
            .filter(s => s.display > 0);
        if (!pts.length) return;
        const values = pts.map(p => p.display);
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
            const x = xAt(i), y = yAt(p.display);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        pts.forEach((p, i) => {
            ctx.beginPath();
            ctx.arc(xAt(i), yAt(p.display), 3, 0, Math.PI * 2);
            ctx.fill();
        });
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillStyle = style.getPropertyValue('--muted').trim() || '#666';
        ctx.fillText(fmtNum(min, 0), pad.l, h - 3);
        ctx.textAlign = 'right';
        ctx.fillText(fmtNum(max, 0), w - pad.r, h - 3);
        ctx.textAlign = 'left';
    }

    // «Economía en vivo» se sustituyó por el consumo calculado con los
    // tanqueos: sin muestras del sensor, sin correcciones por velocidad.
    // Se refresca con cada lectura solo para mantener el panel al día si
    // cambian los datos (por ejemplo al guardar un tanqueo).
    function onLive(nextSample) {
        if (nextSample) sample = nextSample;
        setText('fuelLiveInfo', t('fuel.historyInfo', { n: metrics.count, s: metrics.segments.length }));
        const latest = metrics.latest;
        const avg = metrics.kmPerGal;
        const avgDisplay = consumptionFromKmPerUsGallon(avg, consumptionUnit());
        // Lo que manda en el panel es el promedio; el último tramo es el detalle.
        liveGauge.update({
            value: avgDisplay,
            min: 0,
            max: gaugeMax(avgDisplay),
            unit: consumptionLabel(),
            label: t('fuel.avg'),
            invert: consumptionInverted(),
        });
        const costLabel = t('fuel.costPerDistance', { cur: cur(), unit: distanceShort() });
        const rows = [];
        if (avg != null) rows.push([t('fuel.avg'), fmtConsumption(avg, 1)]);
        if (metrics.costPerKm != null) rows.push([costLabel, fmtCostPerDistance(metrics.costPerKm, 2)]);
        if (metrics.totalPaid > 0) rows.push([t('fuel.paidTotal'), money(metrics.totalPaid)]);
        if (latest) {
            rows.push([t('fuel.last'), fmtConsumption(latest.kmPerGal, 1)]);
            rows.push([t('fuel.distance'), fmtDistance(latest.distanceKm, 0)]);
            rows.push([t('fuel.effectiveGal'), fmtVolume(latest.effectiveGallons, 3)]);
            rows.push([costLabel, fmtCostPerDistance(latest.costPerKm, 2)]);
            rows.push([t('fuel.paid'), money(latest.totalPaid ?? latest.pricePerGallon * latest.gallons)]);
        }
        if (metrics.latestPricePerGallon != null) rows.push([t('fuel.priceGal'), fmtPrice(metrics.latestPricePerGallon, 3)]);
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

    // ── Respaldo completo e importación ───────────────────────
    $('exportBackup')?.addEventListener('click', () => {
        try {
            const backup = buildBackup(store);
            downloadBlob(backup.json, `${backup.filenameBase}.json`);
            setText('exportInfo', t('profile.backupDone'));
            onLog(`Respaldo completo exportado (${backup.data.profiles.length} vehículos)`);
        } catch (err) {
            setText('exportInfo', t('profile.exportError'));
            toast(err.message);
        }
    });

    function importSummaryText(s) {
        return t('import.done', {
            profiles: s.profiles,
            merged: s.mergedProfiles,
            refuels: s.fuel,
            expenses: s.expenses,
            maintenance: s.maintenance,
            skipped: s.skipped,
        });
    }

    $('importFile')?.addEventListener('change', async (ev) => {
        const input = ev.target;
        const file = input?.files?.[0];
        if (!file) return;
        setText('importInfo', t('import.reading'));
        try {
            const text = await file.text();
            const summary = importDocument(store, parseImportText(text));
            input.value = '';
            setText('importInfo', importSummaryText(summary));
            toast(t('import.ok', { n: summary.profiles + summary.mergedProfiles }));
            onLog(`Importado ${file.name}: ${summary.profiles} vehículos nuevos, ${summary.mergedProfiles} existentes`);
            resetAll();
        } catch (err) {
            input.value = '';
            setText('importInfo', err.message);
            toast(err.message);
        }
    });

    function refresh() {
        computeMetrics();
        renderUnits();
        renderProfiles();
        renderFuelTypeOptions($('pfFuelType')?.value);
        renderFuelEntryTypeOptions($('fuelType')?.value);
        renderMaintTypeOptions($('maintType')?.value);
        renderCatalogs();
        renderManualKm();
        renderFuel();
        renderExpense();
        renderMaint();
        renderProfileMaintSummary();
        renderMetrics();
        renderGauges();
        drawHistory();
        checkMaintenanceAlerts();
        onLive(sample);
    }

    const resetAll = () => {
        syncProfileForm();
        resetKmForm();
        resetFuelForm();
        resetExpenseForm();
        resetMaintForm();
        refresh();
    };
    onLang(resetAll);
    // La gráfica vive en el panel Combustible: se redibuja al abrirlo (el
    // canvas no mide nada mientras el panel está oculto) y al cerrar el modal.
    document.querySelector('.tabs button[data-tab="fuel"]')?.addEventListener('click', drawHistory);
    $('fuelDialog')?.addEventListener('close', drawHistory);
    window.addEventListener('resize', drawHistory);
    window.addEventListener('storage', (e) => { if (e.key === FUEL_KEY) resetAll(); });

    // Retención de 12 meses para DTC y anomalías (las grabaciones se podan
    // desde la pestaña Grabar, porque viven en IndexedDB).
    try { store.pruneOldData(); } catch { /* keep going */ }

    resetAll();
    return {
        store, onLive, refresh,
        get metrics() { return metrics; },
        get currentKm() { return currentKm(); },
        get lang() { return getLang(); },
        get currentVehicle() { const p = profile(); return p ? { id: p.id, name: p.name } : null; },
        recordDtcs(result) {
            if (!result || !activeId()) return null;
            return store.saveDtc({
                profileId: activeId(),
                createdAt: result.t || Date.now(),
                source: result.source || '',
                dtcs: result.dtcs || [],
                errors: result.errors || [],
                cleared: result.cleared === true,
            });
        },
        /** Lectura posterior a un borrado confirmado por la ECU. */
        recordDtcCleared(after) {
            if (!activeId()) return null;
            return store.saveDtc({
                profileId: activeId(),
                createdAt: Date.now(),
                source: 'clear',
                dtcs: after?.dtcs || [],
                cleared: true,
            });
        },
        dtcHistory() { return activeId() ? store.dtcLogs(activeId()) : []; },
        anomalyHistory() { return activeId() ? store.anomalyLogs(activeId()) : []; },
        recordEcu(info) {
            if (!info || !activeId()) return;
            store.saveEcu({ profileId: activeId(), createdAt: info.t || Date.now(), profile: info.profile || null, entries: info.entries || [] });
        },
        recordAnomaly(anomaly) {
            if (!anomaly) return null;
            const profileId = anomaly.profileId && store.profile(anomaly.profileId) ? anomaly.profileId : activeId();
            if (!profileId) return null;
            return store.saveAnomaly({ ...anomaly, profileId });
        },
        recordTrip(tripId) { if (tripId && activeId()) store.saveTripLink(activeId(), tripId); },
    };
}
