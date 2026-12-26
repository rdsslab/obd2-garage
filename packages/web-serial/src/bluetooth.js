/**
 * Web Bluetooth (BLE) transport for @obdii/core.
 *
 * IMPORTANT: This works only with BLE ELM327 adapters (GATT). It does NOT work
 * with classic Bluetooth SPP/RFCOMM adapters like most cheap "OBDII" mini clones
 * — those are not exposed by the Web Bluetooth API. For classic SPP on desktop
 * Linux use the server mode; on Android, Web Serial can see paired SPP devices.
 *
 * BLE ELM327 clones expose a UART-like GATT service. Known layouts:
 *  - Nordic UART (NUS): 6e400001-...  RX=6e400002(write) TX=6e400003(notify)
 *  - FFF0 vendor:       0000fff0-...  write=0000fff2       notify=0000fff1
 *  - FFE0 vendor:       0000ffe0-...  char  0000ffe1 (write+notify)
 *  - Microchip ISSC:    49535343-fe7d-4ae5-8fa9-9fafd205e455
 *
 * The transport discovers a writable + notifiable characteristic pair.
 */

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX      = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // write
const NUS_TX      = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // notify

// Common services to request in the chooser filter (must be listed to access).
const OPTIONAL_SERVICES = [
    NUS_SERVICE,
    '0000fff0-0000-1000-8000-00805f9b34fb',
    '0000ffe0-0000-1000-8000-00805f9b34fb',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    '000018f0-0000-1000-8000-00805f9b34fb',
];

export const isWebBluetoothSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

/**
 * Ask the user to pick a BLE device (needs a user gesture).
 * @returns {Promise<BluetoothDevice>}
 */
export async function requestBleDevice() {
    if (!isWebBluetoothSupported()) throw new Error('Este navegador no soporta Web Bluetooth. Usa Chrome o Edge.');
    return navigator.bluetooth.requestDevice({
        // acceptAllDevices because ELM327 clones advertise under many names.
        acceptAllDevices: true,
        optionalServices: OPTIONAL_SERVICES,
    });
}

/** Human label for a BLE device. */
export function describeBleDevice(device) {
    const name = (device && device.name) || 'ELM327 BLE';
    return `${name} (Bluetooth LE)`;
}

function pickChars(chars) {
    const writable = chars.find(c => c.properties.writeWithoutResponse || c.properties.write);
    const notifiable = chars.find(c => c.properties.notify || c.properties.indicate);
    if (writable && notifiable) return { writable, notifiable };
    return null;
}

async function discoverUart(server) {
    // 1) Try known NUS layout explicitly.
    try {
        const svc = await server.getPrimaryService(NUS_SERVICE);
        const rx = await svc.getCharacteristic(NUS_RX);
        const tx = await svc.getCharacteristic(NUS_TX);
        return { writable: rx, notifiable: tx };
    } catch { /* fall through */ }

    // 2) Scan all primary services for a writable+notifiable pair.
    const services = await server.getPrimaryServices();
    for (const svc of services) {
        try {
            const chars = await svc.getCharacteristics();
            // Prefer a pair where write and notify are different chars.
            const writable = chars.find(c => c.properties.writeWithoutResponse || c.properties.write);
            const notifiable = chars.find(c => (c.properties.notify || c.properties.indicate) && c !== writable);
            if (writable && notifiable) return { writable, notifiable };
            const pair = pickChars(chars);
            if (pair) return pair;
        } catch { /* skip service */ }
    }
    throw new Error('No se encontró un servicio UART BLE compatible en el adaptador. ¿Es un ELM327 BLE (no Bluetooth clásico)?');
}

export class WebBluetoothTransport {
    /**
     * @param {BluetoothDevice} device - from requestBleDevice()
     */
    constructor(device) {
        this.device = device;
        this.listeners = new Set();
        this.closeListeners = new Set();
        this.isOpen = false;
        this._server = null;
        this._writable = null;
        this._notifiable = null;
        this._encoder = new TextEncoder();
        this._closing = false;
        this._onDisconnect = this._onDisconnect.bind(this);
        this._onNotify = this._onNotify.bind(this);
    }

    async open() {
        if (!this.device || !this.device.gatt) throw new Error('Dispositivo BLE no válido');
        this._closing = false;
        this.device.addEventListener('gattserverdisconnected', this._onDisconnect);
        this._server = await this.device.gatt.connect();
        const { writable, notifiable } = await discoverUart(this._server);
        this._writable = writable;
        this._notifiable = notifiable;
        await this._notifiable.startNotifications();
        this._notifiable.addEventListener('characteristicvaluechanged', this._onNotify);
        this.isOpen = true;
    }

    _onNotify(event) {
        const v = event && event.target && event.target.value;
        if (!v) return;
        // Copy to a plain Uint8Array (DataView buffer may be shared).
        const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        this.listeners.forEach(cb => cb(bytes));
    }

    _onDisconnect() {
        if (this._closing) return;
        const wasOpen = this.isOpen;
        this.isOpen = false;
        if (wasOpen) this.closeListeners.forEach(cb => cb());
    }

    async write(text) {
        if (!this.isOpen || !this._writable) throw new Error('El adaptador no está conectado');
        const data = this._encoder.encode(text);
        const canNoResp = this._writable.properties.writeWithoutResponse;
        // Chunk to 20 bytes for compatibility with BLE 4.0 links.
        const CHUNK = 20;
        for (let i = 0; i < data.length; i += CHUNK) {
            const chunk = data.slice(i, i + CHUNK);
            if (canNoResp && this._writable.writeValueWithoutResponse) {
                await this._writable.writeValueWithoutResponse(chunk);
            } else {
                await this._writable.writeValue(chunk);
            }
        }
    }

    onData(cb) { this.listeners.add(cb); }
    offData(cb) { this.listeners.delete(cb); }
    onClose(cb) { this.closeListeners.add(cb); }

    async close() {
        this._closing = true;
        this.isOpen = false;
        try { if (this._notifiable) this._notifiable.removeEventListener('characteristicvaluechanged', this._onNotify); } catch { /* ignore */ }
        try { if (this._notifiable && this._notifiable.stopNotifications) await this._notifiable.stopNotifications(); } catch { /* ignore */ }
        try { if (this.device) this.device.removeEventListener('gattserverdisconnected', this._onDisconnect); } catch { /* ignore */ }
        try { if (this.device && this.device.gatt) this.device.gatt.disconnect(); } catch { /* ignore */ }
        this._server = null;
        this._writable = null;
        this._notifiable = null;
        this.listeners.clear();
    }
}
