/**
 * OBD2 Command Definitions
 * Dictionary of common OBD2 PIDs with human-readable names and response parsers.
 */

/**
 * Parse hex bytes string into an array of integer values.
 * @param {string} hex - Hex string like "41 0C 1A F8" or "410C1AF8"
 * @returns {number[]}
 */
export function parseHexBytes(hex) {
  // Strip everything that isn't a hex digit (spaces, newlines, colons, etc.)
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  const bytes = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(parseInt(clean.substring(i, i + 2), 16));
  }
  return bytes;
}

/**
 * Decode DTC code from two bytes.
 * @param {number} byteA 
 * @param {number} byteB 
 * @returns {string}
 */
function decodeDTC(byteA, byteB) {
  const firstCharMap = ['P', 'C', 'B', 'U'];
  const firstChar = firstCharMap[(byteA >> 6) & 0x03];
  const secondChar = (byteA >> 4) & 0x03;
  const rest = ((byteA & 0x0F) << 8) | byteB;
  return `${firstChar}${secondChar}${rest.toString(16).toUpperCase().padStart(3, '0')}`;
}

/**
 * Describe a KWP2000 statusOfDTC byte (ISO 14230-3):
 *   bits 0-3: fault symptom (1 above max, 2 below min, 4 no signal, 8 invalid signal)
 *   bit 4:    readiness (1 = test not completed this cycle)
 *   bits 5-6: storage state (01 stored/not present, 10 maturing/intermittent, 11 present now)
 *   bit 7:    warning lamp (MIL) requested
 * @param {number} status
 * @returns {string}
 */
export function describeKwpDtcStatus(status) {
  const parts = [];
  const storage = (status >> 5) & 0x03;
  parts.push(['no detectado', 'memorizado (no presente ahora)', 'intermitente', 'presente ahora'][storage]);
  if (status & 0x80) parts.push('MIL encendida');
  const symptom = status & 0x0F;
  const symptoms = { 1: 'sobre el máximo', 2: 'bajo el mínimo', 4: 'sin señal', 8: 'señal inválida' };
  if (symptoms[symptom]) parts.push(symptoms[symptom]);
  else if (symptom) parts.push(`síntoma 0x${symptom.toString(16).toUpperCase()}`);
  if (status & 0x10) parts.push('prueba incompleta');
  return `${parts.join(', ')}; 0x${status.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * Common OBD2 commands organized by category.
 */
export const OBD2_COMMANDS = {
  // ═══════════════════════════════════════
  // Engine & Performance
  // ═══════════════════════════════════════
  ENGINE_RPM: {
    name: 'Engine RPM',
    command: '010C',
    unit: 'rpm',
    category: 'Engine',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      // Response: 41 0C A B → RPM = ((A * 256) + B) / 4
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const A = bytes[dataStart + 2];
      const B = bytes[dataStart + 3];
      return ((A * 256) + B) / 4;
    }
  },

  VEHICLE_SPEED: {
    name: 'Vehicle Speed',
    command: '010D',
    unit: 'km/h',
    category: 'Vehicle',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return bytes[dataStart + 2];
    }
  },

  ENGINE_LOAD: {
    name: 'Engine Load',
    command: '0104',
    unit: '%',
    category: 'Engine',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return (bytes[dataStart + 2] * 100) / 255;
    }
  },

  THROTTLE_POSITION: {
    name: 'Throttle Position',
    command: '0111',
    unit: '%',
    category: 'Engine',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return (bytes[dataStart + 2] * 100) / 255;
    }
  },

  // ═══════════════════════════════════════
  // Temperature
  // ═══════════════════════════════════════
  COOLANT_TEMP: {
    name: 'Coolant Temperature',
    command: '0105',
    unit: '°C',
    category: 'Temperature',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return bytes[dataStart + 2] - 40;
    }
  },

  INTAKE_AIR_TEMP: {
    name: 'Intake Air Temperature',
    command: '010F',
    unit: '°C',
    category: 'Temperature',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return bytes[dataStart + 2] - 40;
    }
  },

  // ═══════════════════════════════════════
  // Pressure & Air
  // ═══════════════════════════════════════
  INTAKE_PRESSURE: {
    name: 'Intake Manifold Pressure',
    command: '010B',
    unit: 'kPa',
    category: 'Pressure',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return bytes[dataStart + 2];
    }
  },

  MAF_RATE: {
    name: 'MAF Air Flow Rate',
    command: '0110',
    unit: 'g/s',
    category: 'Air',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const A = bytes[dataStart + 2];
      const B = bytes[dataStart + 3];
      return ((A * 256) + B) / 100;
    }
  },

  // ═══════════════════════════════════════
  // Electrical
  // ═══════════════════════════════════════
  CONTROL_MODULE_VOLTAGE: {
    name: 'Battery Voltage (ELM327)',
    command: 'ATRV',
    unit: 'V',
    category: 'Electrical',
    parse(response) {
      // ATRV returns something like "12.4V" or "14.2V"
      const match = response.match(/(\d+\.?\d*)\s*V/i);
      if (match) return parseFloat(match[1]);
      // Try to parse as plain number
      const num = parseFloat(response);
      return isNaN(num) ? null : num;
    }
  },

  // ═══════════════════════════════════════
  // Fuel
  // ═══════════════════════════════════════
  FUEL_LEVEL: {
    name: 'Fuel Tank Level',
    command: '012F',
    unit: '%',
    category: 'Fuel',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return (bytes[dataStart + 2] * 100) / 255;
    }
  },

  FUEL_CONSUMPTION_RATE: {
    name: 'Fuel Consumption Rate',
    command: '015E',
    unit: 'L/h',
    category: 'Fuel',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const A = bytes[dataStart + 2];
      const B = bytes[dataStart + 3];
      return ((A * 256) + B) / 20;
    }
  },

  FUEL_SYSTEM_STATUS: {
    name: 'Fuel System Status',
    command: '0103',
    unit: '',
    category: 'Fuel',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const statusMap = {
        0: 'Off',
        1: 'Open loop (cold)',
        2: 'Closed loop (O2 sensor)',
        4: 'Open loop (load/decel)',
        8: 'Open loop (failure)',
        16: 'Closed loop (feedback fault)'
      };
      return statusMap[bytes[dataStart + 2]] || `Unknown (${bytes[dataStart + 2]})`;
    }
  },

  // ═══════════════════════════════════════
  // Timing
  // ═══════════════════════════════════════
  TIMING_ADVANCE: {
    name: 'Timing Advance',
    command: '010E',
    unit: '° before TDC',
    category: 'Timing',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      return (bytes[dataStart + 2] / 2) - 64;
    }
  },

  RUN_TIME: {
    name: 'Engine Run Time',
    command: '011F',
    unit: 'seconds',
    category: 'Timing',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const A = bytes[dataStart + 2];
      const B = bytes[dataStart + 3];
      return (A * 256) + B;
    }
  },

  // ═══════════════════════════════════════
  // Diagnostics
  // ═══════════════════════════════════════
  MONITOR_STATUS: {
    name: 'Monitor Status (MIL / Check Engine)',
    command: '0101',
    unit: '',
    category: 'Diagnostics',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const A = bytes[dataStart + 2];
      const milOn = (A & 0x80) !== 0;
      const dtcCount = A & 0x7F;
      return {
        milOn,
        dtcCount,
        text: milOn
          ? `⚠️  CHECK ENGINE ON — ${dtcCount} DTC(s) stored`
          : `✅ No check engine light — ${dtcCount} DTC(s) stored`
      };
    }
  },

  SUPPORTED_PIDS_01_20: {
    name: 'Supported PIDs [01-20]',
    command: '0100',
    unit: 'bitmask',
    category: 'Diagnostics',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x41);
      if (dataStart === -1) return null;
      const supported = [];
      for (let i = 0; i < 4; i++) {
        const byte = bytes[dataStart + 2 + i];
        for (let bit = 7; bit >= 0; bit--) {
          const pid = (i * 8) + (7 - bit) + 1;
          if ((byte >> bit) & 1) {
            supported.push(pid.toString(16).toUpperCase().padStart(2, '0'));
          }
        }
      }
      return supported;
    }
  },

  READ_DTC: {
    name: 'Read Diagnostic Trouble Codes (OBD2)',
    command: '03',
    unit: 'codes',
    category: 'Diagnostics',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      // Response: 43 XX XX XX XX ...
      const dataStart = bytes.indexOf(0x43);
      if (dataStart === -1) return [];
      const dtcs = [];
      for (let i = dataStart + 1; i < bytes.length - 1; i += 2) {
        const byteA = bytes[i];
        const byteB = bytes[i + 1];
        if (byteA === 0 && byteB === 0) continue;
        dtcs.push(decodeDTC(byteA, byteB));
      }
      return dtcs;
    }
  },

  CLEAR_DTC: {
    name: 'Clear Diagnostic Trouble Codes (OBD2)',
    command: '04',
    unit: '',
    category: 'Diagnostics',
    parse(hex) {
      return hex.includes('44') ? 'DTCs cleared successfully' : 'Failed to clear DTCs';
    }
  },

  // ═══════════════════════════════════════
  // Vehicle Info (Mode 09)
  // ═══════════════════════════════════════
  VIN: {
    name: 'Vehicle Identification Number (VIN)',
    command: '0902',
    unit: '',
    category: 'Vehicle Info',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      const dataStart = bytes.indexOf(0x49);
      if (dataStart === -1) return null;
      const vinBytes = bytes.slice(dataStart + 3);
      return vinBytes
        .filter(b => b >= 0x20 && b <= 0x7E)
        .map(b => String.fromCharCode(b))
        .join('');
    }
  },
};

// ═══════════════════════════════════════════════════════════════
// KWP2000 Commands — for vehicles that don't support standard OBD2
// ═══════════════════════════════════════════════════════════════

export const KWP_COMMANDS = {
  // Service 18: readDiagnosticTroubleCodesByStatus
  // Format: 18 [subFunc] [statusMask] [groupHigh] [groupLow]
  // Different group values retrieve different DTC categories
  READ_DTC_KWP_18_VARIANTS: [
    { command: '1800FF00', name: 'Svc 18: group 00 (powertrain)' },
    { command: '1800FFFF', name: 'Svc 18: group FF (all groups)' },
  ],

  // Parser for any Service 18 positive response (0x58)
  // Response: 58 [numberOfDTC] { [DTC high] [DTC low] [statusOfDTC] } x N
  parseDTC18(hex) {
    const bytes = parseHexBytes(hex);
    const dataStart = bytes.indexOf(0x58);
    if (dataStart === -1) return [];
    const count = bytes[dataStart + 1] ?? 0;
    const dtcs = [];
    for (let n = 0, i = dataStart + 2; n < count && i + 2 < bytes.length; n++, i += 3) {
      const byteA = bytes[i];
      const byteB = bytes[i + 1];
      const status = bytes[i + 2];
      if (byteA === 0 && byteB === 0) continue;
      dtcs.push(`${decodeDTC(byteA, byteB)} [${describeKwpDtcStatus(status)}]`);
    }
    return dtcs;
  },

  // Single-command accessor (primary command)
  READ_DTC_KWP_18: {
    name: 'Read DTCs (KWP service 18)',
    command: '1800FF00',
    parse(hex) { return KWP_COMMANDS.parseDTC18(hex); }
  },

  // Service 13: readDiagnosticTroubleCodes
  // 13 FF = read all stored DTCs
  READ_DTC_KWP_13: {
    name: 'Read DTCs (KWP service 13)',
    command: '13FF',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      // Positive response: 53 XX DTC_HIGH DTC_LOW ...
      const dataStart = bytes.indexOf(0x53);
      if (dataStart === -1) return [];
      const dtcs = [];
      for (let i = dataStart + 1; i + 1 < bytes.length; i += 2) {
        const byteA = bytes[i];
        const byteB = bytes[i + 1];
        if (byteA === 0 && byteB === 0) continue;
        dtcs.push(decodeDTC(byteA, byteB));
      }
      return dtcs;
    }
  },

  // Service 14: clearDiagnosticInformation
  // 14 FF 00 = clear all DTCs
  CLEAR_DTC_KWP: {
    name: 'Clear DTCs (KWP service 14)',
    command: '14FF00',
    parse(hex) {
      return hex.replace(/\s/g, '').includes('54') ? 'DTCs cleared successfully' : 'Failed to clear DTCs';
    }
  },

  // Service 17: readStatusOfDiagnosticTroubleCodes
  READ_DTC_STATUS_KWP: {
    name: 'Read DTC Status (KWP service 17)',
    command: '17FF00',
    parse(hex) {
      const bytes = parseHexBytes(hex);
      // Positive response: 57 ...
      const dataStart = bytes.indexOf(0x57);
      if (dataStart === -1) return [];
      const dtcs = [];
      for (let i = dataStart + 1; i + 2 < bytes.length; i += 3) {
        const byteA = bytes[i];
        const byteB = bytes[i + 1];
        const status = bytes[i + 2];
        if (byteA === 0 && byteB === 0) continue;
        const code = decodeDTC(byteA, byteB);
        const statusStr = (status & 0x80) ? ' [active]' : ' [stored]';
        dtcs.push(code + statusStr);
      }
      return dtcs;
    }
  },

  // Service 21 01: Read live data block 01 (raw)
  READ_DATA_21: {
    name: 'Read Data Block 01 (KWP service 21)',
    command: '2101',
    parse(hex) {
      return hex; // Return raw — need vehicle-specific mapping
    }
  },
};

// ═══════════════════════════════════════════════════════════════
// ECU Identification Commands (KWP2000 Service 1A)
// ═══════════════════════════════════════════════════════════════

export const ECU_ID_COMMANDS = {
  ECU_IDENT: {
    name: 'ECU Identification',
    command: '1A80',
    parse(hex) {
      const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
      const idx = clean.toUpperCase().indexOf('5A80');
      if (idx === -1) return null;
      const dataHex = clean.substring(idx + 4);
      let text = '';
      for (let i = 0; i + 1 < dataHex.length; i += 2) {
        const b = parseInt(dataHex.substring(i, i + 2), 16);
        text += (b >= 0x20 && b <= 0x7E) ? String.fromCharCode(b) : '.';
      }
      return text.trim();
    }
  },

  PART_NUMBER: {
    name: 'Part Number',
    command: '1A86',
    parse(hex) {
      const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
      const idx = clean.toUpperCase().indexOf('5A86');
      if (idx === -1) return null;
      const dataHex = clean.substring(idx + 4);
      let text = '';
      for (let i = 0; i + 1 < dataHex.length; i += 2) {
        const b = parseInt(dataHex.substring(i, i + 2), 16);
        text += (b >= 0x20 && b <= 0x7E) ? String.fromCharCode(b) : '.';
      }
      return text.trim();
    }
  },

  HW_VERSION: {
    name: 'Hardware Version',
    command: '1A91',
    parse(hex) {
      const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
      const idx = clean.toUpperCase().indexOf('5A91');
      if (idx === -1) return null;
      const dataHex = clean.substring(idx + 4);
      let text = '';
      for (let i = 0; i + 1 < dataHex.length; i += 2) {
        const b = parseInt(dataHex.substring(i, i + 2), 16);
        text += (b >= 0x20 && b <= 0x7E) ? String.fromCharCode(b) : '.';
      }
      return text.trim();
    }
  },

  SW_VERSION: {
    name: 'Software Version',
    command: '1A9B',
    parse(hex) {
      const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
      const idx = clean.toUpperCase().indexOf('5A9B');
      if (idx === -1) return null;
      const dataHex = clean.substring(idx + 4);
      let text = '';
      for (let i = 0; i + 1 < dataHex.length; i += 2) {
        const b = parseInt(dataHex.substring(i, i + 2), 16);
        text += (b >= 0x20 && b <= 0x7E) ? String.fromCharCode(b) : '.';
      }
      return text.trim();
    }
  },

  SERIAL_NUMBER: {
    name: 'Serial Number',
    command: '1A87',
    parse(hex) {
      const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
      const idx = clean.toUpperCase().indexOf('5A87');
      if (idx === -1) return null;
      const dataHex = clean.substring(idx + 4);
      let text = '';
      for (let i = 0; i + 1 < dataHex.length; i += 2) {
        const b = parseInt(dataHex.substring(i, i + 2), 16);
        text += (b >= 0x20 && b <= 0x7E) ? String.fromCharCode(b) : '.';
      }
      return text.trim();
    }
  },
};

// ═══════════════════════════════════════════════════════════════
// Command catalogs — what a profile can do
// ═══════════════════════════════════════════════════════════════

/**
 * A catalog entry points at one of the dictionaries above, so every parser
 * lives in a single place; the catalog only adds the metadata a profile needs:
 *   protocol  'obd2' | 'kwp2000' | 'any'  (which link answers it)
 *   group     'live' | 'dtc' | 'clear' | 'status' | 'info'
 *   verified  true when seen answering on a physical ECU (calibration notes)
 */
const ref = (dict, key, meta) => ({ key, ...dict[key], ...meta });

/**
 * Standard commands a reasonably modern ECU should answer: OBD2 mode 01 PIDs
 * (ISO 15031-5) plus the KWP2000 services (ISO 14230-3) used for DTCs and
 * identification. This is the GENERAL profile's catalog and the base every
 * other profile extends.
 */
export const GENERAL_COMMANDS = [
  // ── Live data (OBD2 mode 01). Order = "Read All Sensors" order. ──
  ref(OBD2_COMMANDS, 'ENGINE_RPM', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'VEHICLE_SPEED', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'ENGINE_LOAD', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'COOLANT_TEMP', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'INTAKE_AIR_TEMP', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'INTAKE_PRESSURE', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'THROTTLE_POSITION', { protocol: 'obd2', group: 'live' }),
  // ATRV is answered by the adapter itself, in any protocol.
  ref(OBD2_COMMANDS, 'CONTROL_MODULE_VOLTAGE', { protocol: 'any', group: 'live' }),
  ref(OBD2_COMMANDS, 'FUEL_LEVEL', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'TIMING_ADVANCE', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'RUN_TIME', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'MAF_RATE', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'FUEL_SYSTEM_STATUS', { protocol: 'obd2', group: 'live' }),
  ref(OBD2_COMMANDS, 'FUEL_CONSUMPTION_RATE', { protocol: 'obd2', group: 'live' }),

  // ── Trouble codes ──
  ref(OBD2_COMMANDS, 'READ_DTC', { protocol: 'obd2', group: 'dtc' }),
  ref(KWP_COMMANDS, 'READ_DTC_KWP_18', { protocol: 'kwp2000', group: 'dtc' }),
  ref(KWP_COMMANDS, 'READ_DTC_KWP_13', { protocol: 'kwp2000', group: 'dtc' }),
  ref(KWP_COMMANDS, 'READ_DTC_STATUS_KWP', { protocol: 'kwp2000', group: 'dtc' }),
  ref(KWP_COMMANDS, 'READ_DATA_21', { protocol: 'kwp2000', group: 'live' }),

  // ── Status / identification ──
  ref(OBD2_COMMANDS, 'MONITOR_STATUS', { protocol: 'obd2', group: 'status' }),
  ref(OBD2_COMMANDS, 'SUPPORTED_PIDS_01_20', { protocol: 'obd2', group: 'status' }),
  ref(OBD2_COMMANDS, 'VIN', { protocol: 'obd2', group: 'info' }),
  ref(ECU_ID_COMMANDS, 'ECU_IDENT', { protocol: 'kwp2000', group: 'info' }),
  ref(ECU_ID_COMMANDS, 'PART_NUMBER', { protocol: 'kwp2000', group: 'info' }),
  ref(ECU_ID_COMMANDS, 'HW_VERSION', { protocol: 'kwp2000', group: 'info' }),
  ref(ECU_ID_COMMANDS, 'SW_VERSION', { protocol: 'kwp2000', group: 'info' }),
  ref(ECU_ID_COMMANDS, 'SERIAL_NUMBER', { protocol: 'kwp2000', group: 'info' }),

  // ── Write to the ECU (never sent by a scan or a live loop) ──
  ref(OBD2_COMMANDS, 'CLEAR_DTC', { protocol: 'obd2', group: 'clear' }),
  ref(KWP_COMMANDS, 'CLEAR_DTC_KWP', { protocol: 'kwp2000', group: 'clear' }),
];

/**
 * Commands verified on the Siemens VDO SIM2K-33 (SAIC Wuling). Refines the
 * GENERAL catalog: the same wire commands, but marked as seen answering on a
 * physical ECU, plus the service-18 group variants and the identification
 * directory that this ECU supports.
 */
export const KWP_SIM2K33_COMMANDS = [
  {
    key: 'READ_DTC_KWP_18',
    name: 'Read DTCs (KWP service 18, group 00)',
    command: '1800FF00',
    protocol: 'kwp2000',
    group: 'dtc',
    verified: true,
    parse: (hex) => KWP_COMMANDS.parseDTC18(hex),
  },
  {
    key: 'READ_DTC_KWP_18_FFFF',
    name: 'Read DTCs (KWP service 18, group FF)',
    command: '18FFFF00',
    protocol: 'kwp2000',
    group: 'dtc',
    parse: (hex) => KWP_COMMANDS.parseDTC18(hex),
  },
  {
    key: 'READ_DTC_KWP_18_FF00',
    name: 'Read DTCs (KWP service 18, group FF/00)',
    command: '18FF0000',
    protocol: 'kwp2000',
    group: 'dtc',
    parse: (hex) => KWP_COMMANDS.parseDTC18(hex),
  },
  {
    // Decoded by ELM327.parseIdDirectory(), not here: the directory lists the
    // identifiers this ECU implements (see ECU_ID_NAMES).
    key: 'ECU_ID_DIRECTORY',
    name: 'ECU identification directory (KWP service 1A 81)',
    command: '1A81',
    protocol: 'kwp2000',
    group: 'info',
    verified: true,
    parse: () => null,
  },
];

/**
 * Named catalogs. A profile lists the ones it supports in `commands`; later
 * catalogs override earlier ones for the same wire command, so an ECU-specific
 * catalog can refine a generic entry without repeating it.
 */
export const COMMAND_CATALOGS = {
  GENERAL: GENERAL_COMMANDS,
  KWP_SIM2K33: KWP_SIM2K33_COMMANDS,
};

/**
 * Resolve a profile's `commands` list into command objects (deduplicated by
 * wire command). `null`/undefined means the GENERAL catalog.
 * @param {string|string[]} [names]
 * @returns {Array<object>}
 */
export function resolveCommands(names = ['GENERAL']) {
  const list = Array.isArray(names) ? names : [names];
  const byCommand = new Map();
  for (const name of list) {
    for (const cmd of COMMAND_CATALOGS[name] ?? []) {
      byCommand.set(cmd.command, cmd);   // last catalog wins, keeps first position
    }
  }
  return [...byCommand.values()];
}

/** Commands of one group and protocol, ready to poll. */
export function commandsFor(names, { group, protocol } = {}) {
  return resolveCommands(names).filter(c =>
    (!group || c.group === group) &&
    (!protocol || c.protocol === protocol || c.protocol === 'any'));
}

/**
 * Quick-read commands for "Read All Sensors" (OBD2 mode). Derived from the
 * GENERAL catalog so there is a single source of truth; per-profile reads use
 * commandsFor(profile.commands, …) instead.
 *
 * KWP2000 blocks are no longer a fixed list here: each profile declares its
 * own in `dataBlocks` (see profileDataBlocks() in ecu-profiles.js), because
 * the byte layout is ECU-specific.
 */
export const SENSOR_COMMANDS = commandsFor('GENERAL', { group: 'live', protocol: 'obd2' })
  .map(c => c.key);

