/**
 * Exportación de todo lo guardado para un vehículo.
 *
 * Reúne en un único documento los datos del perfil, el kilometraje, los
 * tanqueos, el historial de DTCs, la identificación ECU y las grabaciones
 * de sensores asociadas a ese vehículo (las locales y las del servidor).
 * La misma información se presenta como JSON y como informe HTML legible.
 */
import { fuelMetrics, latestEffectiveKm, maintenanceStatus } from './fuel-model.js';
import { getLang, t } from './i18n.js';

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

/** Construye los datos, el JSON y el HTML de un vehículo. */
export async function buildVehicleReport({ store, profileId, client = null, trips = null, fetchText = null } = {}) {
    const profile = store.profile(profileId) || null;
    const currency = store.currency || 'USD';
    const manualKm = store.odometer(profileId);
    const refuels = store.fuelLogs(profileId);
    const maintenance = store.maintenance(profileId);
    const metrics = fuelMetrics(refuels, { odometerEntries: manualKm });
    const currentKm = latestEffectiveKm(profile, refuels, manualKm, maintenance);
    const dtcHistory = store.dtcLogs(profileId);
    const ecuHistory = store.ecuLogs(profileId);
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
        version: 1,
        generatedAt,
        currency,
        profile,
        currentKm: { km: currentKm.km, source: currentKm.source, date: currentKm.entry?.date || '', time: currentKm.entry?.time || '' },
        metrics,
        manualKm,
        refuels,
        maintenance,
        dtcHistory,
        ecuHistory,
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
    return `<details><summary>${esc(new Date(read.createdAt).toLocaleString())} · ${esc(read.source || t('export.dtcRead'))} · ${read.dtcs.length} ${esc(t('export.codes'))}</summary>
        ${table([t('export.code'), t('export.description'), t('export.status'), 'MIL', t('export.detail')], rows)}
        ${read.errors?.length ? `<p class="muted">${esc(t('export.errors'))}: ${esc(read.errors.join(' · '))}</p>` : ''}
    </details>`;
}

function renderHtml(data) {
    const p = data.profile;
    const label = (key) => esc(t(key));
    const when = (e) => `${e.date || ''} ${e.time || ''}`.trim() || (e.createdAt ? new Date(e.createdAt).toLocaleString() : '—');
    const profileRows = p ? [
        [label('profile.title'), p.name],
        [label('fuel.fuelType'), t(`fuel.${p.fuelType || 'type1'}`)],
        [label('fuel.tank'), num(p.tankCapacity, 1)],
        [label('fuel.initialKm'), num(p.initialKm, 0)],
        [label('fuel.brand'), p.brand || '—'], [label('fuel.model'), p.model || '—'],
        [label('fuel.year'), p.year || '—'], [label('fuel.plate'), p.plate || '—'],
        [label('common.notes'), p.notes || '—'],
    ] : [];
    const metricRows = [
        [label('fuel.kmPerGal'), num(data.metrics.kmPerGal, 1), label('fuel.avg')],
        [label('fuel.costPerKm', { cur: data.currency }), num(data.metrics.costPerKm, 3), label('fuel.avg')],
        [label('fuel.kmPerGal'), num(data.metrics.latestKmPerGal, 1), label('fuel.last')],
        [label('fuel.costPerKm', { cur: data.currency }), num(data.metrics.latestCostPerKm, 3), label('fuel.last')],
    ];
    const kmRows = data.manualKm.map(e => [when(e), num(e.km, 0), e.notes || '—']);
    const fuelRows = data.refuels.map(e => [
        when(e), num(e.km, 0), num(e.gallons, 2), `${data.currency} ${num(e.totalPaid, 2)}`,
        `${data.currency} ${num(e.pricePerGallon, 2)}`, `${num(e.levelAfter, 0)} %`, t(`fuel.${e.fuelType || 'type1'}`), e.notes || '—',
    ]);
    const maintRows = (data.maintenance || []).map(e => {
        const type = t(`maint.type.${e.type || 'other'}`);
        const st = maintenanceStatus(e, data.currentKm?.km);
        const status = st.state === 'due' ? t('maint.status.due')
            : st.state === 'soon' ? t('maint.status.soon')
            : st.state === 'ok' ? t('maint.status.ok')
            : '—';
        return [
            when(e), type, num(e.km, 0),
            e.durationKm ? `${num(e.durationKm, 0)} km` : '—',
            st.dueKm ? `${num(st.dueKm, 0)} km` : '—',
            status,
            e.alertEnabled ? t('common.yes') : t('common.no'),
            e.notes || '—',
        ];
    });
    const ecu = data.ecuHistory[0];
    const ecuRows = (ecu?.entries || []).map(e => [e.name, e.text || (e.empty ? t('ecu.notProgrammed') : '—'), e.hex || '—']);
    const recRows = (list) => list.map(tr => [
        tr.startedAt ? new Date(tr.startedAt).toLocaleString() : tr.id,
        `${tr.samples ?? '—'} ${label('export.samples')}`,
        tr.bytes != null ? `${Math.round(tr.bytes / 1024)} KB` : '—',
        tr.csv != null ? label('export.csvIncluded') : (tr.csvError ? label('export.csvUnavailable') : (tr.records ? `${tr.records.length} ${label('export.samples')}` : '—')),
    ]);
    const section = (title, body) => `<section><h2>${title}</h2>${body}</section>`;

    return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t('export.title'))} — ${esc(p?.name || '')}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;color:#17202a;margin:0 auto;padding:20px;max-width:960px}
h1,h2{line-height:1.25}h2{margin-top:28px;border-bottom:1px solid #dde3ea;padding-bottom:6px;font-size:1.15rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{border:1px solid #dde3ea;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f2f6fa}tr:nth-child(even) td{background:#fafcfd}details{margin:8px 0;padding:6px;border:1px solid #e4e9ef;border-radius:6px}
summary{cursor:pointer;font-weight:600}.muted,.empty{color:#5b6b7b}.head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media print{button{display:none}body{padding:0}}
</style></head><body>
<div class="head"><h1>${esc(t('export.title'))} — ${esc(p?.name || t('fuel.noProfiles'))}</h1>
<button onclick="print()">${esc(t('export.print'))}</button></div>
<p class="muted">${esc(t('export.generated'))}: ${esc(new Date(data.generatedAt).toLocaleString())} · ${esc(data.currency)}</p>
${section(label('profile.title'), table([label('export.field'), label('export.value')], profileRows))}
${section(label('profile.currentTitle'), `<p><strong>${num(data.currentKm.km, 0)} km</strong> · ${esc(t(`profile.source${data.currentKm.source[0].toUpperCase()}${data.currentKm.source.slice(1)}`))}</p>`)}
${section(label('fuel.metricsTitle'), table([label('export.field'), label('export.value'), label('export.detail')], metricRows))}
${section(label('profile.manualList'), table([label('common.date'), label('common.km'), label('common.notes')], kmRows))}
${section(label('fuel.list'), table([label('common.date'), label('common.km'), label('fuel.gallons'), label('fuel.totalPaid'), label('fuel.priceGal'), label('fuel.levelAfter'), label('fuel.fuelType'), label('common.notes')], fuelRows))}
${section(label('maint.title'), table([label('common.date'), label('maint.type'), label('common.km'), label('maint.interval'), label('maint.dueKm'), label('maint.status'), label('maint.alert'), label('common.notes')], maintRows))}
${section(label('export.dtcs'), data.dtcHistory.length ? data.dtcHistory.map(dtcTable).join('') : `<p class="empty">${esc(t('export.noData'))}</p>`)}
${section(label('export.ecu'), ecu ? `<p class="muted">${esc(new Date(ecu.createdAt).toLocaleString())}${ecu.profile?.name ? ` · ${esc(ecu.profile.name)} — ${esc(ecu.profile.vehicle)}` : ''}</p>${table([label('export.field'), label('export.value'), 'HEX'], ecuRows)}` : `<p class="empty">${esc(t('export.noData'))}</p>`)}
${section(label('export.recordings'), `<h3>${esc(t('export.localRecordings'))}</h3>${table([label('common.date'), label('export.samples'), label('export.size'), label('export.detail')], recRows(data.recordings.local))}
<h3>${esc(t('export.serverRecordings'))}</h3>${table([label('common.date'), label('export.samples'), label('export.size'), label('export.detail')], recRows(data.recordings.server))}
<p class="hint">${esc(t('export.csvNote'))}</p>`)}
${data.notes.length ? section(label('export.errors'), `<p>${esc(data.notes.join(' · '))}</p>`) : ''}
</body></html>`;
}
