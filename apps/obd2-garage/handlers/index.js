/**
 * Handlers HTTP para OpenFusionAPI
 *
 * Cada handler recibe: (req, res, { sequelize, user, params, query, body, ... })
 * - `user` = `request.openfusionapi.user` (usuario de plataforma)
 * - `sequelize` = instancia de Sequelize con modelos registrados
 * - `params` = parámetros de ruta (/vehicles/:id → { id })
 * - `query` = query string parseada
 * - `body` = body parseado (JSON)
 */
import { registerAuthHandlers } from './auth.js';
import { registerOrgHandlers } from './org.js';
import { registerVehicleHandlers } from './vehicle.js';
import { registerBookHandlers } from './book.js';
import { registerDiagnosticsHandlers } from './diagnostics.js';
import { registerAttachmentHandlers } from './attachments.js';
import { registerLinkHandlers } from './links.js';
import { registerSyncHandlers } from './sync.js';
import { registerReminderHandlers } from './reminders.js';
import { registerNotificationHandlers } from './notifications.js';
import { registerBillingHandlers } from './billing.js';
import { registerAdminHandlers } from './admin.js';
import { registerStaticHandlers } from './static.js';

export function registerHandlers(app) {
    const prefix = '/api/obd2-garage';

    // 1. Static files (PWA shell) - debe ir ANTES que API
    registerStaticHandlers(app, prefix);

    // 2. Auth (login, register, me)
    registerAuthHandlers(app, prefix);

    // 3. Organización y onboarding
    registerOrgHandlers(app, prefix);

    // 4. Vehículos
    registerVehicleHandlers(app, prefix);

    // 5. Libro del taller (combustible, gastos, mantenimiento)
    registerBookHandlers(app, prefix);

    // 6. Diagnóstico (DTC, anomalías, grabaciones)
    registerDiagnosticsHandlers(app, prefix);

    // 7. Adjuntos
    registerAttachmentHandlers(app, prefix);

    // 8. Emparejamiento (vehicle links)
    registerLinkHandlers(app, prefix);

    // 9. Sincronización
    registerSyncHandlers(app, prefix);

    // 10. Recordatorios
    registerReminderHandlers(app, prefix);

    // 11. Notificaciones
    registerNotificationHandlers(app, prefix);

    // 12. Facturación y planes
    registerBillingHandlers(app, prefix);

    // 13. Administración
    registerAdminHandlers(app, prefix);

    console.log('[obd2-garage] Handlers registrados bajo:', prefix);
}