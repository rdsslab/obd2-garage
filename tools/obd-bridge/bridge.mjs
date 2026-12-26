#!/usr/bin/env node
/**
 * Minimal local bridge: Serial (RFCOMM/USB) <-> HTTP+SSE for the PWA.
 *
 * Why: on Linux desktop Chrome Web Serial does not enumerate /dev/rfcomm*.
 * This tiny bridge exposes the serial port over http://127.0.0.1 so the PWA
 * (WebSocket/HTTP transport) can use a classic-SPP ELM327 without the full
 * server mode.
 *
 * Usage:
 *   node tools/obd-bridge/bridge.mjs --com /dev/rfcomm0 [--port 8787] [--baud 38400]
 *
 * Endpoints (CORS enabled):
 *   POST /open    -> opens the serial port
 *   POST /close   -> closes the serial port
 *   POST /write   -> body = raw text to write to serial
 *   GET  /events  -> SSE stream; each message is {"type":"data","b64":"..."} or {"type":"closed"}
 *   GET  /status  -> {"open":bool,"path":"..."}
 *
 * Note: if the PWA is served over https, browsers block http://127.0.0.1 as
 * mixed content. Use the http dev/PWA URL (localhost) or the full server mode.
 */
import http from 'node:http';
import { NodeSerialTransport } from '../../packages/serial-node/src/index.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]?.startsWith('--') ? true : all[i + 1] ?? true]);
    return acc;
}, []));
const COM = String(args.com || '');
const PORT = Number(args.port || 8787);
const BAUD = Number(args.baud || 38400);
if (!COM) {
    console.error('Usage: node tools/obd-bridge/bridge.mjs --com /dev/rfcomm0 [--port 8787] [--baud 38400]');
    process.exit(1);
}

let transport = null;
const clients = new Set(); // SSE response objects

function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function send(res, code, obj) {
    cors(res);
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
}

function broadcast(event) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const c of clients) {
        try { c.write(line); } catch { clients.delete(c); }
    }
}

function onData(chunk) {
    const b64 = Buffer.from(chunk).toString('base64');
    broadcast({ type: 'data', b64 });
}

async function doOpen() {
    if (transport?.isOpen) return { open: true, path: COM };
    transport = new NodeSerialTransport(COM, BAUD);
    await transport.open();
    transport.onData(onData);
    // best-effort close detection: poll isOpen (serialport emits close; we wrap it)
    const port = transport.port;
    if (port && typeof port.on === 'function') {
        port.on('close', () => { broadcast({ type: 'closed' }); });
    }
    return { open: true, path: COM };
}

async function doClose() {
    if (transport) {
        try { await transport.close(); } catch { /* ignore */ }
        transport = null;
    }
    return { open: false, path: COM };
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let data = '';
        req.on('data', (c) => { data += c; if (data.length > 1_000_000) { req.destroy(); reject(new Error('too big')); } });
        req.on('end', () => resolve(data));
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }

    try {
        if (req.method === 'GET' && url.pathname === '/events') {
            cors(res);
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            });
            res.write('\n');
            clients.add(res);
            req.on('close', () => clients.delete(res));
            return;
        }
        if (req.method === 'GET' && url.pathname === '/status') {
            return send(res, 200, { open: !!transport?.isOpen, path: COM, baud: BAUD });
        }
        if (req.method === 'POST' && url.pathname === '/open') {
            const r = await doOpen();
            console.log(`[bridge] abierto ${COM}`);
            return send(res, 200, r);
        }
        if (req.method === 'POST' && url.pathname === '/close') {
            const r = await doClose();
            console.log(`[bridge] cerrado ${COM}`);
            return send(res, 200, r);
        }
        if (req.method === 'POST' && url.pathname === '/write') {
            if (!transport?.isOpen) return send(res, 409, { error: 'Port not open' });
            const body = await readBody(req);
            transport.write(body);
            return send(res, 200, { ok: true });
        }
        send(res, 404, { error: 'Not found' });
    } catch (err) {
        console.error(`[bridge] error: ${err.message}`);
        send(res, 500, { error: err.message });
    }
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`OBD bridge listening on http://127.0.0.1:${PORT}`);
    console.log(`Serial: ${COM} @ ${BAUD}`);
    console.log('Endpoints: /open /close /write /events /status');
});
