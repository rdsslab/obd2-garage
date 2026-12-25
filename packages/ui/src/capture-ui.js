/**
 * Panel de captura para ECUs no soportadas (pestaña «ECU»).
 *
 * Cuando un vehículo de otra marca no conecta o lee mal los datos, esto graba
 * cada comando y su respuesta (los fracasos también), permite anotar el estado
 * del motor y descarga un JSON para enviarlo al desarrollador: con eso se crea
 * o mejora el perfil de esa ECU y el usuario puede volver a intentarlo.
 *
 * Nada se sube a ningún servidor: el archivo viaja por los medios del usuario
 * (correo, mensajería). Por eso la anonimización del VIN viene activada.
 */
import { captureFileName, createLineageStore, nextCaptureLineage } from '@obdii/core';
import { downloadBlob } from './profile-export.js';
import { appVersion } from './shop-link.js';
import { onLang, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };

/** Estados del motor que conviene marcar durante la captura. */
const MARKS = [
    { label: 'contacto ON', key: 'cap.markOn' },
    { label: 'ralentí', key: 'cap.markIdle' },
    { label: 'acelerón', key: 'cap.markRev' },
    { label: 'motor apagado', key: 'cap.markOff' },
];

/**
 * @param {object} o
 * @param {object} o.client - debe exponer startCapture/stopCapture/… (DirectClient)
 * @param {(msg:string) => void} [o.toast]
 * @param {(entry:object) => void} [o.onLog]
 * @param {() => object} [o.getState]
 * @param {string} [o.platform]
 */
export function startCaptureUI({ client, toast = () => {}, onLog = () => {}, getState = () => ({}), platform = 'pwa' } = {}) {
    const card = $('captureCard');
    if (!card) return;
    // El cliente remoto (servidor) todavía no expone la captura: ocultar la tarjeta.
    if (typeof client.startCapture !== 'function' || typeof client.captureBundle !== 'function') {
        card.hidden = true;
        return;
    }
    card.hidden = false;

    let status = { active: false, frames: 0, truncated: false, elapsedMs: 0, markers: [] };
    let discovering = false;
    let progress = { done: 0, total: 0 };
    // Serie de capturas por vehículo: enlaza cada bundle con el anterior.
    const lineageStore = createLineageStore(globalThis.localStorage ?? null);
    // El cliente remoto responde por HTTP (promesa); el local, no. ambos valen.
    Promise.resolve(client.captureStatus?.())
        .then((s) => { if (s) { status = s; render(); } })
        .catch(() => { /* sin servidor: se queda inactivo */ });

    const showError = (msg) => {
        const el = $('capError');
        if (!el) return;
        el.textContent = msg || '';
        el.hidden = !msg;
    };

    function renderMarks() {
        const row = $('capMarks');
        if (!row) return;
        row.innerHTML = `<span class="muted">${esc(t('cap.markHint'))}</span>`
            + MARKS.map(m => `<button class="btn ghost" data-mark="${esc(m.label)}">${esc(t(m.key))}</button>`).join('');
        row.querySelectorAll('button[data-mark]').forEach(b => b.addEventListener('click', async () => {
            // await vale igual para el cliente local (devuelve el marcador) y
            // para el remoto (promesa HTTP).
            const marker = await client.markCapture(b.dataset.mark);
            if (marker) toast(t('cap.marked', { marker }));
        }));
    }

    function render() {
        const toggle = $('capToggle');
        if (toggle) {
            toggle.textContent = t(status.active ? 'cap.stop' : 'cap.start');
            toggle.classList.toggle('danger', !!status.active);
            toggle.classList.toggle('primary', !status.active);
        }
        const discover = $('capDiscover');
        if (discover) discover.disabled = discovering || getState().status !== 'connected';
        const download = $('capDownload');
        if (download) download.disabled = discovering || status.frames === 0;
        const marks = $('capMarks');
        if (marks) marks.hidden = !status.active;

        const secs = Math.round((status.elapsedMs || 0) / 1000);
        if (discovering) setText('capStatus', t('cap.discovering', { done: progress.done, total: progress.total || '?' }));
        else if (status.active) setText('capStatus', t('cap.recording', { n: status.frames, s: secs }));
        else if (status.frames > 0) setText('capStatus', t('cap.stopped', { n: status.frames, s: secs }));
        else setText('capStatus', t('cap.idle'));

        const trunc = $('capTruncated');
        if (trunc) trunc.hidden = !status.truncated;
    }

    $('capToggle')?.addEventListener('click', async () => {
        showError('');
        try {
            if (status.active) {
                status = (await client.stopCapture()) ?? status;
                toast(t('cap.stoppedToast'));
            } else {
                status = (await client.startCapture()) ?? status;
                toast(t('cap.started'));
                onLog({ level: 'info', msg: t('cap.logStarted'), t: Date.now() });
            }
        } catch (err) { showError(err.message); }
        render();
    });

    $('capDiscover')?.addEventListener('click', async () => {
        showError('');
        discovering = true;
        progress = { done: 0, total: 0 };
        render();
        try {
            const r = await client.runDiscovery({
                onProgress: (p) => { progress = { done: p.done, total: p.total }; render(); },
            });
            const ok = r.results.filter(x => x.status === 'ok').length;
            toast(t('cap.discoverDone', { ok, total: r.results.length }));
            onLog({ level: 'info', msg: t('cap.logDiscover', { ok, total: r.results.length }), t: Date.now() });
        } catch (err) { showError(err.message); }
        finally { discovering = false; render(); }
    });

    $('capDownload')?.addEventListener('click', async () => {
        showError('');
        try {
            const val = (id) => $(id)?.value.trim() ?? '';
            const vehicle = {
                brand: val('capBrand'), model: val('capModel'), year: val('capYear'),
                country: val('capCountry'), engine: val('capEngine'), notes: val('capNotes'),
            };
            // Trazabilidad: enlaza con la última captura de este vehículo para
            // que el desarrollador vea qué refinamiento es cada archivo.
            const lineage = nextCaptureLineage(lineageStore.get(vehicle));
            const bundle = await client.captureBundle({
                vehicle,
                includeIdentifiers: !!$('capIdentifiers')?.checked,
                app: { version: appVersion(), platform },
                lineage,
            });
            lineageStore.remember(vehicle, {
                id: bundle.lineage?.id, attempt: bundle.lineage?.attempt, captureId: bundle.captureId,
            });
            downloadBlob(JSON.stringify(bundle, null, 2), captureFileName(bundle), 'application/json;charset=utf-8');
            toast(t('cap.downloaded', { n: bundle.summary.frames, attempt: bundle.lineage?.attempt ?? 1 }));
            onLog({ level: 'info', msg: t('cap.logDownload', { n: bundle.summary.frames, attempt: bundle.lineage?.attempt ?? 1 }), t: Date.now() });
            render();
        } catch (err) { showError(err.message); }
    });

    client.on('capture', (s) => { status = s; render(); });
    onLang(() => { renderMarks(); render(); });

    renderMarks();
    render();
}
