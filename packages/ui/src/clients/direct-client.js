/**
 * DirectClient: the UI runs the whole diagnostic session in the browser
 * (ObdSession from @obdii/core) and talks to the ELM327 through Web Serial.
 * Used by the PWA. Same contract as RemoteClient (see remote-client.js).
 *
 * Single user, so clearing DTCs asks for confirmation only (no PIN).
 */
import { ObdSession, listProfiles, generateHTMLReport } from '@obdii/core';
import { dateTime } from '../time-format.js';
import {
    WebSerialTransport, requestPort, getGrantedPorts, describeSerialPort, isWebSerialSupported,
    WebBluetoothTransport, requestBleDevice, describeBleDevice, isWebBluetoothSupported,
    WebBridgeTransport, DEFAULT_BRIDGE_URL,
} from '@obdii/web-serial';

const NEW_PORT = 'new';
const NEW_BLE = 'new-ble';
const NEW_BRIDGE = 'bridge';

export class DirectClient {
    /**
     * @param {object} [o] - other transports (e.g. the ESP32 bridge); default Web Serial
     * @param {(portRef: any) => object} [o.makeTransport]
     * @param {(portRef: any) => string} [o.describePort]
     * @param {object} [o.capabilities]
     */
    constructor({ makeTransport, describePort, capabilities } = {}) {
        const webSerial = !makeTransport;
        this.listeners = {};
        // capture runs in this browser (the session lives here), so every
        // DirectClient variant — Web Serial, ESP32 bridge, demo — can do it.
        // localProfiles: listProfiles() resolves in-process, so a remote ECU
        // catalog can be merged here (the server variant answers over HTTP).
        this.capabilities = {
            capture: true,
            localProfiles: true,
            ...(capabilities || { choosePort: true, sharedSession: false, clearNeedsPin: false, webSerial: isWebSerialSupported(), webBluetooth: isWebBluetoothSupported() }),
        };
        // Perfil preselectado cuando el usuario no ha elegido ninguno (la demo
        // lo fija al SIM2K-33). null → el primero de listProfiles() (GENERAL).
        this.defaultProfile = null;
        this.ports = [];            // SerialPort/BLE refs, index = id
        this._reportUrl = null;
        this._describePort = describePort || ((ref) => {
            if (ref && ref.__kind === 'ble') return describeBleDevice(ref.device);
            if (ref && ref.__kind === 'bridge') return `Puente local (${ref.url})`;
            return describeSerialPort(ref);
        });
        this.session = new ObdSession({
            makeTransport: makeTransport || ((ref) => {
                const t = (ref && ref.__kind === 'ble')
                    ? new WebBluetoothTransport(ref.device)
                    : (ref && ref.__kind === 'bridge')
                        ? new WebBridgeTransport(ref.url)
                        : new WebSerialTransport(ref);
                t.onClose(() => {
                    const st = this.session.state.status;
                    if (st === 'connected' || st === 'watch') {
                        this.session.linkLost('Se perdió la conexión con el adaptador (Bluetooth o USB)');
                    }
                });
                return t;
            }),
            describePort: this._describePort,
        });
        for (const ev of ['live', 'dtcs', 'ecu-info', 'log', 'ecu-link', 'capture']) this.session.on(ev, (d) => this._emit(ev, d));
        this.session.on('state', () => this._emit('state', this._state()));
        if (webSerial && isWebSerialSupported()) {
            navigator.serial.addEventListener('disconnect', (e) => {
                const st = this.session.state.status;
                if (e.target === this.session.portRef && (st === 'connected' || st === 'watch')) {
                    this.session.linkLost('El adaptador se desconectó');
                }
            });
            // The adapter is back (Bluetooth re-linked): do not wait for the next retry.
            navigator.serial.addEventListener('connect', (e) => {
                if (e.target === this.session.portRef) this.session.reconnectNow();
            });
        }
        if (typeof document !== 'undefined') {
            // Android pauses the page in the background; retry as soon as it is visible again.
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && this.session.state.status === 'reconnecting') this.session.reconnectNow();
            });
        }
    }

    _state() {
        return { ...this.session.state, clearEnabled: true };
    }

    on(event, cb) {
        (this.listeners[event] ||= []).push(cb);
        return this;
    }

    _emit(event, data) {
        (this.listeners[event] || []).forEach(cb => cb(data));
    }

    start() {
        this._emit('link', { online: true });
        this._emit('state', this._state());
        if (this.capabilities.webSerial === false && !this.capabilities.webBluetooth) {
            this._emit('log', { level: 'warn', msg: 'Este navegador no soporta Web Serial ni Web Bluetooth. Usa Chrome o Edge (en Android, Chrome reciente).', t: Date.now() });
        } else if (this.capabilities.webSerial === false && this.capabilities.webBluetooth) {
            this._emit('log', { level: 'warn', msg: 'Web Serial no disponible; puedes usar un adaptador Bluetooth LE (BLE) si tu ELM327 es BLE.', t: Date.now() });
        }
    }

    async listPorts() {
        const bleRefs = this.ports.filter(p => p && p.__kind === 'ble');
        const bridgeRefs = this.ports.filter(p => p && p.__kind === 'bridge');
        this.ports = this.capabilities.webSerial === false ? [] : await getGrantedPorts();
        // Keep BLE/bridge refs picked earlier in this session (no browser list API).
        for (const r of [...bleRefs, ...bridgeRefs]) if (!this.ports.includes(r)) this.ports.push(r);
        const list = this.ports.map((p, i) => {
            if (p && p.__kind === 'ble') {
                const name = describeBleDevice(p.device);
                return { path: String(i), label: `${name} (usado antes)`, friendlyName: name, bt: null, mac: null, isBle: true };
            }
            if (p && p.__kind === 'bridge') {
                const name = `Puente local (${p.url})`;
                return { path: String(i), label: `${name} (usado antes)`, friendlyName: name, bt: null, mac: null, isBridge: true };
            }
            const name = describeSerialPort(p);
            return { path: String(i), label: `${name} (usado antes)`, friendlyName: name, bt: null, mac: null };
        });
        if (this.capabilities.webSerial !== false) {
            list.push({ path: NEW_PORT, label: 'Elegir adaptador… (serie / BT emparejado)', friendlyName: 'Puerto serie o Bluetooth emparejado (SPP)', bt: null, mac: null, isNew: true });
        }
        if (this.capabilities.webBluetooth) {
            list.push({ path: NEW_BLE, label: 'Elegir adaptador Bluetooth LE (BLE)…', friendlyName: 'ELM327 BLE (GATT, no Bluetooth clásico)', bt: null, mac: null, isNew: true, isBle: true });
        }
        // Local bridge (for classic SPP/rfcomm on Linux desktop where Web Serial can't enumerate it).
        list.push({ path: NEW_BRIDGE, label: 'Puente local (/dev/rfcomm0 vía bridge)…', friendlyName: `Puente local ${DEFAULT_BRIDGE_URL}`, bt: null, mac: null, isNew: true, isBridge: true });
        return list;
    }

    async listProfiles() { return listProfiles(); }

    async _pick(path) {
        if (path === NEW_BRIDGE) {
            const url = (typeof window !== 'undefined' && window.prompt)
                ? (window.prompt('URL del puente local (bridge)', DEFAULT_BRIDGE_URL) || DEFAULT_BRIDGE_URL)
                : DEFAULT_BRIDGE_URL;
            const ref = { __kind: 'bridge', url: String(url).replace(/\/$/, '') };
            const existing = this.ports.find(p => p && p.__kind === 'bridge' && p.url === ref.url);
            if (existing) return existing;
            this.ports.push(ref);
            return ref;
        }
        if (path === NEW_BLE) {
            const device = await requestBleDevice(); // must run inside the click handler
            const ref = { __kind: 'ble', device };
            const existing = this.ports.find(p => p && p.__kind === 'ble' && p.device && p.device.id && p.device.id === device.id);
            if (existing) return existing;
            this.ports.push(ref);
            return ref;
        }
        if (path === NEW_PORT || !this.ports[Number(path)]) {
            const port = await requestPort();    // must run inside the click handler
            if (!this.ports.includes(port)) this.ports.push(port);
            return port;
        }
        return this.ports[Number(path)];
    }

    async connect(path, profile) {
        return this.session.connect(await this._pick(path), profile);
    }

    /** ATRV only (ELM327, no ECU): works with the ignition off. */
    async watchBattery(path) {
        return this.session.watchBattery(await this._pick(path));
    }

    disconnect() { return this.session.disconnect(); }
    readVoltage() { return this.session.readVoltage(); }
    readDtcs() { return this.session.readDtcs(); }
    readEcuInfo() { return this.session.readEcuInfo(); }
    startLive() { return this.session.startLive(); }
    stopLive() { return this.session.stopLive(); }

    /** Confirmation happens in the UI; there is no PIN on a personal device. */
    clearDtcs() { return this.session.clearDtcs('este dispositivo'); }

    // ── capture (diagnóstico de ECUs desconocidas) ────────────
    startCapture(opts) { return this.session.startCapture(opts); }
    stopCapture() { return this.session.stopCapture(); }
    markCapture(label) { return this.session.markCapture(label); }
    runDiscovery(opts) { return this.session.runDiscovery(opts); }
    captureStatus() { return this.session.captureStatus(); }
    captureBundle(opts) { return this.session.captureBundle(opts); }

    reportUrl() {
        const last = this.session.lastDtcs;
        if (!last) return null;
        if (this._reportUrl) URL.revokeObjectURL(this._reportUrl);
        const dtcs = last.dtcs.map(d => `${d.code}${d.detail ? ` [${d.detail}]` : ''}`);
        const html = generateHTMLReport(dtcs, dateTime(last.t));
        this._reportUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        return this._reportUrl;
    }
}
