/**
 * Transport that talks to the local OBD bridge (tools/obd-bridge/bridge.mjs).
 *
 * Use this on Linux desktop when you have a classic Bluetooth SPP ELM327 exposed
 * as /dev/rfcomm0 (Chrome Web Serial can't enumerate rfcomm devices). Run the
 * bridge locally, then pick "Puente local" in the PWA.
 *
 * Bridge protocol (http://127.0.0.1:PORT):
 *   POST /open  POST /close  POST /write (body=text)
 *   GET  /events  (SSE: {"type":"data","b64":"..."} | {"type":"closed"})
 */

export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:8787';

export class WebBridgeTransport {
    /**
     * @param {string} [baseUrl]
     */
    constructor(baseUrl = DEFAULT_BRIDGE_URL) {
        this.baseUrl = String(baseUrl || DEFAULT_BRIDGE_URL).replace(/\/$/, '');
        this.listeners = new Set();
        this.closeListeners = new Set();
        this.isOpen = false;
        this._es = null;
        this._closing = false;
    }

    async open() {
        this._closing = false;
        const res = await fetch(`${this.baseUrl}/open`, { method: 'POST' });
        if (!res.ok) {
            let msg = `HTTP ${res.status}`;
            try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ }
            throw new Error(`No se pudo abrir el puente (${this.baseUrl}): ${msg}`);
        }
        await this._openEvents();
        this.isOpen = true;
    }

    _openEvents() {
        return new Promise((resolve, reject) => {
            const es = new EventSource(`${this.baseUrl}/events`);
            this._es = es;
            let settled = false;
            es.onopen = () => { if (!settled) { settled = true; resolve(); } };
            es.onerror = () => {
                if (!settled) { settled = true; reject(new Error(`No se pudo conectar al puente en ${this.baseUrl}. ¿Está corriendo tools/obd-bridge/bridge.mjs?`)); return; }
                if (this._closing) return;
                // EventSource will try to auto-reconnect; treat as lost link.
                this._handleLost();
            };
            es.onmessage = (ev) => {
                let msg;
                try { msg = JSON.parse(ev.data); } catch { return; }
                if (msg && msg.type === 'closed') { this._handleLost(); return; }
                if (msg && msg.type === 'data' && msg.b64) {
                    const bin = atob(msg.b64);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    this.listeners.forEach(cb => cb(bytes));
                }
            };
        });
    }

    _handleLost() {
        if (this._closing || !this.isOpen) return;
        this.isOpen = false;
        try { if (this._es) this._es.close(); } catch { /* ignore */ }
        this._es = null;
        this.closeListeners.forEach(cb => cb());
    }

    async write(text) {
        if (!this.isOpen) throw new Error('El adaptador no está conectado');
        const res = await fetch(`${this.baseUrl}/write`, { method: 'POST', body: String(text) });
        if (!res.ok) {
            let msg = `HTTP ${res.status}`;
            try { const j = await res.json(); msg = j.error || msg; } catch { /* ignore */ }
            throw new Error(`Error escribiendo al puente: ${msg}`);
        }
    }

    onData(cb) { this.listeners.add(cb); }
    offData(cb) { this.listeners.delete(cb); }
    onClose(cb) { this.closeListeners.add(cb); }

    async close() {
        this._closing = true;
        this.isOpen = false;
        try { if (this._es) this._es.close(); } catch { /* ignore */ }
        this._es = null;
        try { await fetch(`${this.baseUrl}/close`, { method: 'POST' }); } catch { /* ignore */ }
        this.listeners.clear();
    }
}
