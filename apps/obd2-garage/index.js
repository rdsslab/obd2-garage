/**
 * OBD2 Garage - OpenFusionAPI App Entry Point
 *
 * Este archivo registra todos los handlers, modelos, jobs y configuración
 * para la plataforma OpenFusionAPI.
 */
import { registerHandlers } from './handlers/index.js';
import { registerModels } from './models/index.js';
import { registerJobs } from './jobs/index.js';

// OpenFusionAPI inyecta `app` con métodos para registrar componentes
export default function (app) {
    // 1. Registrar modelos de base de datos (Sequelize)
    registerModels(app);

    // 2. Registrar handlers HTTP (API + static)
    registerHandlers(app);

    // 3. Registrar jobs programados (IntervalTask)
    registerJobs(app);

    // 4. Configuración de la app
    app.config = {
        name: 'obd2-garage',
        version: '1.0.0',
        apiPrefix: '/api/obd2-garage',
    };

    console.log('[obd2-garage] App inicializada:', app.config);
}