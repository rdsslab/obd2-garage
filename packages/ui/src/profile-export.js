/**
 * Exportación de todo lo guardado para un vehículo.
 *
 * Reúne en un único documento los datos del perfil, el kilometraje, los
 * tanqueos, el historial de DTCs, la identificación ECU y las grabaciones
 * de sensores asociadas a ese vehículo (las locales y las del servidor).
 * La misma información se presenta como JSON y como informe HTML legible.
 */
import { fuelMetrics, isFullTank, latestEffectiveKm, maintenanceCost, maintenanceStatus } from './fuel-model.js';
import { getLang, t } from './i18n.js';
import { dateTime, day } from './time-format.js';
import {
    consumptionFromKmPerUsGallon, consumptionUnitFor, fromKm, fromUsGallons, priceFromUsGallon, shortUnitLabel,
} from './units.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n, d = 2) => (n == null || n === '' ? '—' : Number(n).toFixed(d).replace(/\.0+$/, ''));

/** Descarga un texto como archivo (JSON o HTML) sin dependencias externas. */
export function downloadBlob(content, filename, type = 'application/json;charset=utf-8') {
    const blob = new Blob(['\ufeff', content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

const safeName = (s) => String(s || 'vehiculo').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'vehiculo';

const defaultFetchText = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
};

/**
 * Respaldo completo del dispositivo (todos los vehículos) en un solo JSON.
 * No incluye las grabaciones de sensores: viven en IndexedDB y se descargan
 * aparte como CSV.
 */
export function buildBackup(store) {
    const state = store.read();
    const data = {
        type: 'obdii-garage-backup',
        version: state.version,
        exportedAt: new Date().toISOString(),
        currency: state.currency,
        settings: state.settings,
        catalogs: state.catalogs,
        activeProfileId: state.activeProfileId,
        profiles: state.profiles,
        odometer: state.odometer,
        fuel: state.fuel,
        expenses: state.expenses,
        maintenance: state.maintenance,
        dtc: state.dtc,
        ecu: state.ecu,
        anomalies: state.anomalies || [],
    };
    const stamp = new Date().toISOString().slice(0, 10);
    return {
        data,
        json: JSON.stringify(data, null, 2),
        filenameBase: `obdii_respaldo_${stamp}`,
    };
}

/** Construye los datos, el JSON y el HTML de un vehículo. */
export async function buildVehicleReport({ store, profileId, client = null, trips = null, fetchText = null } = {}) {
    const profile = store.profile(profileId) || null;
    const currency = store.currency || 'USD';
    const settings = store.settings;
    const manualKm = store.odometer(profileId);
    const refuels = store.fuelLogs(profileId);
    const expenses = store.expenses(profileId);
    const maintenance = store.maintenance(profileId);
    const catalogs = {
        fuelTypes: store.fuelTypes(),
        maintenanceTypes: store.maintenanceTypes(),
    };
    const metrics = fuelMetrics(refuels, { odometerEntries: manualKm });
    const currentKm = latestEffectiveKm(profile, refuels, manualKm, maintenance);
    const dtcHistory = store.dtcLogs(profileId);
    const ecuHistory = store.ecuLogs(profileId);
    const anomalies = store.anomalyLogs(profileId);
    const links = new Map(store.tripLinks(profileId).map(l => [l.tripId, l]));
    const notes = [];

    let local = [];
    let serverList = null;
    if (trips?.backend) {
        const backend = trips.backend;
        try {
            const list = await backend.list();
            if (backend.kind === 'server') {
                serverList = list;
            } else {
                local = list
                    .filter(tr => tr.meta?.vehiculoId === profileId || links.has(tr.id))
                    .map(tr => ({ ...tr, vehiculoId: tr.meta?.vehiculoId || links.get(tr.id)?.profileId || profileId }));
                if (typeof backend.records === 'function') {
                    for (const tr of local) {
                        try { tr.records = await backend.records(tr.id); }
                        catch (err) { tr.recordsError = err.message; notes.push(`${tr.id}: ${err.message}`); }
                    }
                }
            }
        } catch (err) { notes.push(t('export.localError', { msg: err.message })); }
    }

    let server = [];
    if (client?.capabilities?.serverTrips && typeof client.tripList === 'function') {
        try {
            const list = serverList || await client.tripList();
            server = (list || [])
                .filter(tr => links.has(tr.id))
                .map(tr => ({ ...tr, vehiculoId: profileId }));
            const getText = fetchText || defaultFetchText;
            for (const tr of server) {
                try { tr.csv = await getText(client.tripCsvUrl(tr.id)); }
                catch (err) { tr.csvError = err.message; notes.push(`${tr.id}: ${err.message}`); }
            }
        } catch (err) { notes.push(t('export.serverError', { msg: err.message })); }
    }

    const generatedAt = new Date().toISOString();
    const data = {
        type: 'obdii-vehicle-export',
        version: 3,
        generatedAt,
        currency,
        settings,
        catalogs,
        profile,
        currentKm: { km: currentKm.km, source: currentKm.source, date: currentKm.entry?.date || '', time: currentKm.entry?.time || '' },
        metrics,
        manualKm,
        refuels,
        expenses,
        maintenance,
        dtcHistory,
        ecuHistory,
        anomalies,
        recordings: { local, server },
        notes,
    };
    const filenameBase = `obdii_${safeName(profile?.name)}${new Date().toISOString().slice(0, 10)}`;
    return {
        data,
        json: JSON.stringify(data, null, 2),
        html: renderHtml(data),
        filenameBase,
        recordings: [...local, ...server],
    };
}

function table(headers, rows, emptyKey = 'export.noData') {
    if (!rows.length) return `<p class="empty">${esc(t(emptyKey))}</p>`;
    return `<table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function dtcTable(read) {
    const rows = read.dtcs.map(d => [
        d.code, d.description || '—',
        d.present ? t('dtc.present') : t('dtc.stored'),
        d.milOn ? t('dtc.mil') : '—',
        d.detail || '—',
    ]);
    return `<details><summary>${esc(dateTime(read.createdAt))} · ${esc(read.source || t('export.dtcRead'))} · ${read.dtcs.length} ${esc(t('export.codes'))}</summary>
        ${table([t('export.code'), t('export.description'), t('export.status'), 'MIL', t('export.detail')], rows)}
        ${read.errors?.length ? `<p class="muted">${esc(t('export.errors'))}: ${esc(read.errors.join(' · '))}</p>` : ''}
    </details>`;
}

function renderHtml(data) {
    const p = data.profile;
    const settings = data.settings || { distanceUnit: 'km', volumeUnit: 'gal_us', consumptionUnit: 'km_l' };
    const label = (key) => esc(t(key));
    const i18nOr = (key, fallback) => {
        const value = t(key);
        return value === key ? fallback : value;
    };
    const fuelTypes = new Map((data.catalogs?.fuelTypes || []).map(x => [x.code, x]));
    const maintTypes = new Map((data.catalogs?.maintenanceTypes || []).map(x => [x.code, x]));
    const fuelName = (code) => {
        const item = fuelTypes.get(code);
        if (item?.customName && item.name) return item.name;
        return i18nOr(`fuel.type.${code}`, item?.name || code || '—');
    };
    const maintName = (code) => {
        const item = maintTypes.get(code);
        if (item?.customName && item.name) return item.name;
        return i18nOr(`maint.type.${code}`, item?.name || code || '—');
    };
    const money = (value) => (value == null ? '—' : `${data.currency} ${num(value, 2)}`);
    const dist = (km, d = 0) => (km == null ? '—' : `${num(fromKm(km, settings.distanceUnit), d)} ${shortUnitLabel(settings.distanceUnit)}`);
    const vol = (gallons, d = 2) => (gallons == null ? '—' : `${num(fromUsGallons(gallons, settings.volumeUnit), d)} ${shortUnitLabel(settings.volumeUnit)}`);
    const price = (perGallon) => (perGallon == null ? '—' : `${data.currency} ${num(priceFromUsGallon(perGallon, settings.volumeUnit), 2)}/${shortUnitLabel(settings.volumeUnit)}`);
    // La unidad de consumo se deriva de distancia + volumen, como en la app.
    const consUnit = consumptionUnitFor(settings.distanceUnit, settings.volumeUnit);
    const cons = (kmPerGallon, d = 1) => {
        const value = consumptionFromKmPerUsGallon(kmPerGallon, consUnit);
        return value == null ? '—' : `${num(value, d)} ${shortUnitLabel(consUnit)}`;
    };
    const costPerDist = (costPerKm, d = 2) => {
        if (costPerKm == null) return '—';
        const kmPerDisplay = fromKm(1, settings.distanceUnit) || 1;
        return `${data.currency} ${num(costPerKm / kmPerDisplay, d)}/${shortUnitLabel(settings.distanceUnit)}`;
    };
    const when = (e) => `${e.date || ''} ${e.time || ''}`.trim() || (e.createdAt ? dateTime(e.createdAt) : '—');
    const profileRows = p ? [
        [label('profile.title'), p.name],
        [label('fuel.fuelType'), fuelName(p.fuelType)],
        [label('fuel.tank'), vol(p.tankCapacity, 1)],
        [label('fuel.initialKm'), dist(p.initialKm, 0)],
        [label('fuel.brand'), p.brand || '—'], [label('fuel.model'), p.model || '—'],
        [label('fuel.year'), p.year || '—'], [label('fuel.plate'), p.plate || '—'],
        [label('settings.distanceUnit'), t(`units.distance.${settings.distanceUnit}`)],
        [label('settings.volumeUnit'), t(`units.volume.${settings.volumeUnit}`)],
        [label('settings.consumptionUnit'), t(`units.consumption.${consUnit}`)],
        [label('common.notes'), p.notes || '—'],
    ] : [];
    const metricRows = [
        [label('export.consumption'), cons(data.metrics.kmPerGal, 1), label('fuel.avg')],
        [label('export.costPerDistance'), costPerDist(data.metrics.costPerKm, 3), label('fuel.avg')],
        [label('export.consumption'), cons(data.metrics.latestKmPerGal, 1), label('fuel.last')],
        [label('export.costPerDistance'), costPerDist(data.metrics.latestCostPerKm, 3), label('fuel.last')],
    ];
    const kmRows = data.manualKm.map(e => [when(e), dist(e.km, 0), e.notes || '—']);
    const fuelRows = data.refuels.map(e => [
        when(e), dist(e.km, 0), vol(e.gallons, 3), money(e.totalPaid),
        price(e.pricePerGallon), t(isFullTank(e) ? 'fuel.fullTankShort' : 'fuel.partialShort'), fuelName(e.fuelType), e.notes || '—',
    ]);
    const maintRows = (data.maintenance || []).map(e => {
        const st = maintenanceStatus(e, data.currentKm?.km);
        const status = st.state === 'due' ? t('maint.status.due')
            : st.state === 'soon' ? t('maint.status.soon')
            : st.state === 'ok' ? t('maint.status.ok')
            : '—';
        return [
            when(e), maintName(e.type), dist(e.km, 0),
            e.durationKm ? dist(e.durationKm, 0) : '—',
            e.intervalMonths ? t('maint.monthsShort', { n: e.intervalMonths }) : '—',
            st.dueKm ? dist(st.dueKm, 0) : '—',
            st.dueAt ? day(st.dueAt) : '—',
            status,
            money(maintenanceCost(e)),
            e.alertEnabled ? t('common.yes') : t('common.no'),
            e.partNumber || '—',
            e.notes || '—',
        ];
    });
    const expenseRows = (data.expenses || []).map(e => [
        when(e), i18nOr(`expense.category.${e.category}`, e.category || '—'),
        money(e.amount), e.vendor || '—', e.notes || '—',
    ]);
    const anomalyRows = (data.anomalies || []).map(e => [
        dateTime(e.createdAt),
        i18nOr(`anomaly.rule.${e.rule}`, e.rule || '—'),
        i18nOr(`anomaly.severity.${e.severity}`, e.severity || '—'),
        e.value == null ? '—' : String(e.value),
        e.message || '—',
    ]);
    const ecu = data.ecuHistory[0];
    const ecuRows = (ecu?.entries || []).map(e => [e.name, e.text || (e.empty ? t('ecu.notProgrammed') : '—'), e.hex || '—']);
    const recRows = (list) => list.map(tr => [
        tr.startedAt ? dateTime(tr.startedAt) : tr.id,
        `${tr.samples ?? '—'} ${label('export.samples')}`,
        tr.bytes != null ? `${Math.round(tr.bytes / 1024)} KB` : '—',
        tr.csv != null ? label('export.csvIncluded') : (tr.csvError ? label('export.csvUnavailable') : (tr.records ? `${tr.records.length} ${label('export.samples')}` : '—')),
    ]);
    const section = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
    const source = data.currentKm?.source || 'initial';
    const sourceLabel = t(`profile.source${source[0].toUpperCase()}${source.slice(1)}`);

    return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t('export.title'))} — ${esc(p?.name || '')}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;color:#17202a;margin:0 auto;padding:20px;max-width:1100px}
h1,h2{line-height:1.25}h2{margin-top:28px;border-bottom:1px solid #dde3ea;padding-bottom:6px;font-size:1.15rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{border:1px solid #dde3ea;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f2f6fa}tr:nth-child(even) td{background:#fafcfd}details{margin:8px 0;padding:6px;border:1px solid #e4e9ef;border-radius:6px}
summary{cursor:pointer;font-weight:600}.muted,.empty{color:#5b6b7b}.head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media print{button{display:none}body{padding:0}}
</style></head><body>
<div class="head"><h1>${esc(t('export.title'))} — ${esc(p?.name || t('fuel.noProfiles'))}</h1>
<button onclick="print()">${esc(t('export.print'))}</button></div>
<p class="muted">${esc(t('export.generated'))}: ${esc(dateTime(data.generatedAt))} · ${esc(data.currency)}</p>
${section(label('profile.title'), table([label('export.field'), label('export.value')], profileRows))}
${section(label('profile.currentTitle'), `<p><strong>${dist(data.currentKm.km, 0)}</strong> · ${esc(sourceLabel)}</p>`)}
${section(label('fuel.metricsTitle'), table([label('export.field'), label('export.value'), label('export.detail')], metricRows))}
${section(label('profile.manualList'), table([label('common.date'), label('common.km'), label('common.notes')], kmRows))}
${section(label('fuel.list'), table([label('common.date'), label('common.km'), label('fuel.gallons'), label('fuel.totalPaid'), label('fuel.priceGal'), label('fuel.fullTank'), label('fuel.fuelType'), label('common.notes')], fuelRows))}
${section(label('expense.title'), table([label('common.date'), label('expense.category'), label('expense.amount'), label('expense.vendor'), label('common.notes')], expenseRows))}
${section(label('maint.title'), table([label('common.date'), label('maint.type'), label('common.km'), label('maint.interval'), label('maint.months'), label('maint.dueKm'), label('maint.dueAt'), label('maint.status'), label('maint.totalCost'), label('maint.alert'), label('maint.partNumber'), label('common.notes')], maintRows))}
${section(label('export.dtcs'), data.dtcHistory.length ? data.dtcHistory.map(dtcTable).join('') : `<p class="empty">${esc(t('export.noData'))}</p>`)}
${section(label('export.anomalies'), table([label('common.date'), label('anomaly.rule'), label('anomaly.severity'), label('export.value'), label('anomaly.message')], anomalyRows))}
${section(label('export.ecu'), ecu ? `<p class="muted">${esc(dateTime(ecu.createdAt))}${ecu.profile?.name ? ` · ${esc(ecu.profile.name)} — ${esc(ecu.profile.vehicle)}` : ''}</p>${table([label('export.field'), label('export.value'), 'HEX'], ecuRows)}` : `<p class="empty">${esc(t('export.noData'))}</p>`)}
${section(label('export.recordings'), `<h3>${esc(t('export.localRecordings'))}</h3>${table([label('common.date'), label('export.samples'), label('export.size'), label('export.detail')], recRows(data.recordings.local))}
<h3>${esc(t('export.serverRecordings'))}</h3>${table([label('common.date'), label('export.samples'), label('export.size'), label('export.detail')], recRows(data.recordings.server))}
<p class="hint">${esc(t('export.csvNote'))}</p>`)}
${data.notes.length ? section(label('export.errors'), `<p>${esc(data.notes.join(' · '))}</p>`) : ''}
</body></html>`;
}
