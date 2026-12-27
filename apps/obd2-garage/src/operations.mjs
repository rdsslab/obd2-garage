/**
 * MANIFIESTO DE ENDPOINTS DE GARAGE — ARCHIVO GENERADO (node src/gen-manifest.mjs).
 *
 * Cada entrada describe UN endpoint nativo del recurso estático
 * `/api/obd2-garage/<resource>/<env>`. El código lo bundlea `src/build.mjs`
 * desde los exports de `@obd2/garage-core/operations/garage`.
 *
 * Todo endpoint es `access: 0` (público para la plataforma) porque la
 * autenticación la impone Garage dentro del handler con su propio JWT. Si la
 * plataforma exigiera su bearer, la PWA personal (que manda el token de Garage
 * en `Authorization`) no podría llamar. Los fallos de auth son 403, nunca 401.
 *
 * `mcp.enabled` convierte la operación en tool MCP (solo lecturas en v1).
 *
 * No editar a mano: regenerar con
 * `node apps/obd2-garage/src/gen-manifest.mjs`.
 */

export const APP_NAME = 'obd2-garage';

/** Cabeceras que la PWA (mismo origen) y la PWA personal (cross-origin) envían. */
const CORS = {
    origin: true,
    credentials: true,
    allowedHeaders: [
        'content-type',
        'authorization',
        'x-garage-token',
        'x-org-id',
        'x-garage-job-token',
    ],
    methods: ['GET', 'POST', 'OPTIONS'],
};

/**
 * @typedef {Object} Operation
 * @property {string} key          Identificador interno estable.
 * @property {string} exportName   Export de `operations/garage.js`.
 * @property {string} method       GET | POST.
 * @property {string} resource     Recurso dentro de la app (empieza por `/`).
 * @property {string} title
 * @property {string} description
 * @property {object} schemaIn     JSON Schema de entrada (MCP/docs).
 * @property {boolean} [mcp]       Publicar como tool MCP (solo lecturas en v1).
 */

/** @type {Operation[]} */
export const OPERATIONS = [
    {
        key: "db_init",
        exportName: "dbInit",
        method: "POST",
        resource: "/db/init",
        title: "Garage database init",
        description: "Aplica migraciones y, opcionalmente, el seed de datos demo. Requiere X-Garage-Job-Token cuando la AppVar está definida.",
        schemaIn: {
            "type": "object",
            "properties": {
                "seed": {
                    "type": "boolean",
                    "description": "Crear datos demo."
                }
            },
            "additionalProperties": false
        },
        mcp: false,
    },
    {
        key: "seed_demo",
        exportName: "seedDemo",
        method: "POST",
        resource: "/seed/demo",
        title: "Garage seed demo",
        description: "Crea (una sola vez) la organización demo con vehículos, libro, diagnóstico y notificaciones. Requiere X-Garage-Job-Token.",
        schemaIn: {
            "type": "object",
            "additionalProperties": false
        },
        mcp: false,
    },
    {
        key: "health",
        exportName: "health",
        method: "GET",
        resource: "/health",
        title: "Garage health",
        description: "READ ONLY: estado del servicio, versión desplegada, esquema aplicado y conectividad con la base de datos del taller.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "authLogin",
        exportName: "authLogin",
        method: "POST",
        resource: "/auth/login",
        title: "POST /auth/login",
        description: "post /auth/login.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "authRegister",
        exportName: "authRegister",
        method: "POST",
        resource: "/auth/register",
        title: "POST /auth/register",
        description: "post /auth/register.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "authMe",
        exportName: "authMe",
        method: "GET",
        resource: "/auth/me",
        title: "Yo",
        description: "READ ONLY: yo.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "orgsList",
        exportName: "orgsList",
        method: "GET",
        resource: "/orgs/list",
        title: "Listar organizaciones",
        description: "READ ONLY: listar organizaciones.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "orgsCreate",
        exportName: "orgsCreate",
        method: "POST",
        resource: "/orgs/create",
        title: "Crear organizaciones",
        description: "crear organizaciones.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "orgsCurrent",
        exportName: "orgsCurrent",
        method: "GET",
        resource: "/orgs/current",
        title: "GET /orgs/current",
        description: "READ ONLY: get /orgs/current.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "orgsUpdate",
        exportName: "orgsUpdate",
        method: "POST",
        resource: "/orgs/update",
        title: "Actualizar organizaciones",
        description: "actualizar organizaciones. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "locationsList",
        exportName: "locationsList",
        method: "GET",
        resource: "/locations/list",
        title: "Listar ubicaciones",
        description: "READ ONLY: listar ubicaciones. Requiere capacidad location.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "locationsCreate",
        exportName: "locationsCreate",
        method: "POST",
        resource: "/locations/create",
        title: "Crear ubicaciones",
        description: "crear ubicaciones. Requiere capacidad location.manage.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "locationsUpdate",
        exportName: "locationsUpdate",
        method: "POST",
        resource: "/locations/update",
        title: "Actualizar ubicaciones",
        description: "actualizar ubicaciones. Requiere capacidad location.manage.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "locationsDelete",
        exportName: "locationsDelete",
        method: "POST",
        resource: "/locations/delete",
        title: "Eliminar ubicaciones",
        description: "eliminar ubicaciones. Requiere capacidad location.delete.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "membersList",
        exportName: "membersList",
        method: "GET",
        resource: "/members/list",
        title: "Listar miembros",
        description: "READ ONLY: listar miembros. Requiere capacidad member.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "membersCreate",
        exportName: "membersCreate",
        method: "POST",
        resource: "/members/create",
        title: "Crear miembros",
        description: "crear miembros. Requiere capacidad member.manage.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "membersUpdate",
        exportName: "membersUpdate",
        method: "POST",
        resource: "/members/update",
        title: "Actualizar miembros",
        description: "actualizar miembros. Requiere capacidad member.manage.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "membersDelete",
        exportName: "membersDelete",
        method: "POST",
        resource: "/members/delete",
        title: "Eliminar miembros",
        description: "eliminar miembros. Requiere capacidad member.manage.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "customersList",
        exportName: "customersList",
        method: "GET",
        resource: "/customers/list",
        title: "Listar clientes",
        description: "READ ONLY: listar clientes. Requiere capacidad customer.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "customersCreate",
        exportName: "customersCreate",
        method: "POST",
        resource: "/customers/create",
        title: "Crear clientes",
        description: "crear clientes. Requiere capacidad customer.create.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "customersUpdate",
        exportName: "customersUpdate",
        method: "POST",
        resource: "/customers/update",
        title: "Actualizar clientes",
        description: "actualizar clientes. Requiere capacidad customer.update.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehiclesList",
        exportName: "vehiclesList",
        method: "GET",
        resource: "/vehicles/list",
        title: "Listar vehículos",
        description: "READ ONLY: listar vehículos. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehiclesCreate",
        exportName: "vehiclesCreate",
        method: "POST",
        resource: "/vehicles/create",
        title: "Crear vehículos",
        description: "crear vehículos. Requiere capacidad vehicle.create.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehiclesGet",
        exportName: "vehiclesGet",
        method: "GET",
        resource: "/vehicles/get",
        title: "Obtener vehículos",
        description: "READ ONLY: obtener vehículos. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehiclesUpdate",
        exportName: "vehiclesUpdate",
        method: "POST",
        resource: "/vehicles/update",
        title: "Actualizar vehículos",
        description: "actualizar vehículos. Requiere capacidad vehicle.update.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehiclesArchive",
        exportName: "vehiclesArchive",
        method: "POST",
        resource: "/vehicles/archive",
        title: "Archivar vehículos",
        description: "archivar vehículos. Requiere capacidad vehicle.archive.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "auditList",
        exportName: "auditList",
        method: "GET",
        resource: "/audit/list",
        title: "Listar auditoría",
        description: "READ ONLY: listar auditoría. Requiere capacidad audit.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "adminRetentionPurge",
        exportName: "adminRetentionPurge",
        method: "POST",
        resource: "/admin/retention-purge",
        title: "POST /admin/retention-purge",
        description: "post /admin/retention-purge. Requiere capacidad purge.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "adminBusinessDataPurge",
        exportName: "adminBusinessDataPurge",
        method: "POST",
        resource: "/admin/business-data-purge",
        title: "POST /admin/business-data-purge",
        description: "post /admin/business-data-purge. Requiere capacidad purge.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "catalogsFuelTypesList",
        exportName: "catalogsFuelTypesList",
        method: "GET",
        resource: "/catalogs/fuel-types/list",
        title: "Listar catálogo de combustibles",
        description: "READ ONLY: listar catálogo de combustibles. Requiere capacidad catalog.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "catalogsFuelTypesCreate",
        exportName: "catalogsFuelTypesCreate",
        method: "POST",
        resource: "/catalogs/fuel-types/create",
        title: "Crear catálogo de combustibles",
        description: "crear catálogo de combustibles. Requiere capacidad catalog.manage.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "catalogsFuelTypesUpdate",
        exportName: "catalogsFuelTypesUpdate",
        method: "POST",
        resource: "/catalogs/fuel-types/update",
        title: "Actualizar catálogo de combustibles",
        description: "actualizar catálogo de combustibles. Requiere capacidad catalog.manage.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "catalogsMaintenanceTypesList",
        exportName: "catalogsMaintenanceTypesList",
        method: "GET",
        resource: "/catalogs/maintenance-types/list",
        title: "Listar catálogo de mantenimientos",
        description: "READ ONLY: listar catálogo de mantenimientos. Requiere capacidad catalog.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "catalogsMaintenanceTypesCreate",
        exportName: "catalogsMaintenanceTypesCreate",
        method: "POST",
        resource: "/catalogs/maintenance-types/create",
        title: "Crear catálogo de mantenimientos",
        description: "crear catálogo de mantenimientos. Requiere capacidad catalog.manage.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "catalogsMaintenanceTypesUpdate",
        exportName: "catalogsMaintenanceTypesUpdate",
        method: "POST",
        resource: "/catalogs/maintenance-types/update",
        title: "Actualizar catálogo de mantenimientos",
        description: "actualizar catálogo de mantenimientos. Requiere capacidad catalog.manage.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "fuelEntriesList",
        exportName: "fuelEntriesList",
        method: "GET",
        resource: "/fuel-entries/list",
        title: "Listar combustible",
        description: "READ ONLY: listar combustible. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "fuelEntriesCreate",
        exportName: "fuelEntriesCreate",
        method: "POST",
        resource: "/fuel-entries/create",
        title: "Crear combustible",
        description: "crear combustible. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "fuelEntriesUpdate",
        exportName: "fuelEntriesUpdate",
        method: "POST",
        resource: "/fuel-entries/update",
        title: "Actualizar combustible",
        description: "actualizar combustible. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "fuelEntriesDelete",
        exportName: "fuelEntriesDelete",
        method: "POST",
        resource: "/fuel-entries/delete",
        title: "Eliminar combustible",
        description: "eliminar combustible. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "expensesList",
        exportName: "expensesList",
        method: "GET",
        resource: "/expenses/list",
        title: "Listar gastos",
        description: "READ ONLY: listar gastos. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "expensesCreate",
        exportName: "expensesCreate",
        method: "POST",
        resource: "/expenses/create",
        title: "Crear gastos",
        description: "crear gastos. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "expensesUpdate",
        exportName: "expensesUpdate",
        method: "POST",
        resource: "/expenses/update",
        title: "Actualizar gastos",
        description: "actualizar gastos. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "expensesDelete",
        exportName: "expensesDelete",
        method: "POST",
        resource: "/expenses/delete",
        title: "Eliminar gastos",
        description: "eliminar gastos. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenancePlansList",
        exportName: "maintenancePlansList",
        method: "GET",
        resource: "/maintenance-plans/list",
        title: "Listar planes de mantenimiento",
        description: "READ ONLY: listar planes de mantenimiento. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "maintenancePlansCreate",
        exportName: "maintenancePlansCreate",
        method: "POST",
        resource: "/maintenance-plans/create",
        title: "Crear planes de mantenimiento",
        description: "crear planes de mantenimiento. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenancePlansUpdate",
        exportName: "maintenancePlansUpdate",
        method: "POST",
        resource: "/maintenance-plans/update",
        title: "Actualizar planes de mantenimiento",
        description: "actualizar planes de mantenimiento. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenancePlansDelete",
        exportName: "maintenancePlansDelete",
        method: "POST",
        resource: "/maintenance-plans/delete",
        title: "Eliminar planes de mantenimiento",
        description: "eliminar planes de mantenimiento. Requiere capacidad maintenance.plan.delete.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenanceRecordsList",
        exportName: "maintenanceRecordsList",
        method: "GET",
        resource: "/maintenance-records/list",
        title: "Listar registros de mantenimiento",
        description: "READ ONLY: listar registros de mantenimiento. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "maintenanceRecordsCreate",
        exportName: "maintenanceRecordsCreate",
        method: "POST",
        resource: "/maintenance-records/create",
        title: "Crear registros de mantenimiento",
        description: "crear registros de mantenimiento. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenanceRecordsUpdate",
        exportName: "maintenanceRecordsUpdate",
        method: "POST",
        resource: "/maintenance-records/update",
        title: "Actualizar registros de mantenimiento",
        description: "actualizar registros de mantenimiento. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "maintenanceRecordsDelete",
        exportName: "maintenanceRecordsDelete",
        method: "POST",
        resource: "/maintenance-records/delete",
        title: "Eliminar registros de mantenimiento",
        description: "eliminar registros de mantenimiento. Requiere capacidad cost.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehiclesTimeline",
        exportName: "vehiclesTimeline",
        method: "GET",
        resource: "/vehicles/timeline",
        title: "GET /vehicles/timeline",
        description: "READ ONLY: get /vehicles/timeline. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehiclesMetrics",
        exportName: "vehiclesMetrics",
        method: "GET",
        resource: "/vehicles/metrics",
        title: "GET /vehicles/metrics",
        description: "READ ONLY: get /vehicles/metrics. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehiclesCostReport",
        exportName: "vehiclesCostReport",
        method: "GET",
        resource: "/vehicles/cost-report",
        title: "GET /vehicles/cost-report",
        description: "READ ONLY: get /vehicles/cost-report. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "syncPush",
        exportName: "syncPush",
        method: "POST",
        resource: "/sync/push",
        title: "POST /sync/push",
        description: "post /sync/push. Requiere capacidad sync.push.",
        schemaIn: {
            "type": "object",
            "properties": {
                "device_id": {
                    "type": "string",
                    "description": "ID de dispositivo (cadena)."
                },
                "changes": {
                    "type": "array",
                    "description": "Lista de operaciones de sync (crea/update/archiva).",
                    "items": {
                        "type": "object"
                    }
                }
            },
            "required": [
                "device_id",
                "changes"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "syncPull",
        exportName: "syncPull",
        method: "GET",
        resource: "/sync/pull",
        title: "GET /sync/pull",
        description: "READ ONLY: get /sync/pull. Requiere capacidad sync.pull.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "syncStatus",
        exportName: "syncStatus",
        method: "GET",
        resource: "/sync/status",
        title: "GET /sync/status",
        description: "READ ONLY: get /sync/status. Requiere capacidad sync.pull.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehiclesPairingCode",
        exportName: "vehiclesPairingCode",
        method: "POST",
        resource: "/vehicles/pairing-code",
        title: "POST /vehicles/pairing-code",
        description: "post /vehicles/pairing-code. Requiere capacidad vehicle.update.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehicleLinksList",
        exportName: "vehicleLinksList",
        method: "GET",
        resource: "/vehicle-links/list",
        title: "Listar vínculos de vehículo",
        description: "READ ONLY: listar vínculos de vehículo. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "linksAccept",
        exportName: "linksAccept",
        method: "POST",
        resource: "/links/accept",
        title: "POST /links/accept",
        description: "post /links/accept.",
        schemaIn: {
            "type": "object",
            "properties": {
                "code": {
                    "type": "string",
                    "description": "Código de emparejamiento de 8 caracteres."
                },
                "deviceId": {
                    "type": "string",
                    "description": "Identificador del dispositivo."
                },
                "permissions": {
                    "type": "array",
                    "description": "Permisos concedidos.",
                    "items": {
                        "type": "string"
                    }
                },
                "consentVersion": {
                    "type": "string",
                    "description": "Versión del consentimiento aceptado."
                }
            },
            "required": [
                "code",
                "deviceId"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "linksMe",
        exportName: "linksMe",
        method: "GET",
        resource: "/links/me",
        title: "GET /links/me",
        description: "READ ONLY: get /links/me.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "vehicleLinksUpdate",
        exportName: "vehicleLinksUpdate",
        method: "POST",
        resource: "/vehicle-links/update",
        title: "Actualizar vínculos de vehículo",
        description: "actualizar vínculos de vehículo.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "vehicleLinksDelete",
        exportName: "vehicleLinksDelete",
        method: "POST",
        resource: "/vehicle-links/delete",
        title: "Eliminar vínculos de vehículo",
        description: "eliminar vínculos de vehículo.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "dtcEventsList",
        exportName: "dtcEventsList",
        method: "GET",
        resource: "/dtc-events/list",
        title: "Listar códigos DTC",
        description: "READ ONLY: listar códigos dtc. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "dtcEventsCreate",
        exportName: "dtcEventsCreate",
        method: "POST",
        resource: "/dtc-events/create",
        title: "Crear códigos DTC",
        description: "crear códigos dtc. Requiere capacidad dtc.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "anomaliesList",
        exportName: "anomaliesList",
        method: "GET",
        resource: "/anomalies/list",
        title: "Listar anomalías",
        description: "READ ONLY: listar anomalías. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "anomaliesCreate",
        exportName: "anomaliesCreate",
        method: "POST",
        resource: "/anomalies/create",
        title: "Crear anomalías",
        description: "crear anomalías. Requiere capacidad dtc.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "anomaliesUpdate",
        exportName: "anomaliesUpdate",
        method: "POST",
        resource: "/anomalies/update",
        title: "Actualizar anomalías",
        description: "actualizar anomalías. Requiere capacidad dtc.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "recordingsList",
        exportName: "recordingsList",
        method: "GET",
        resource: "/recordings/list",
        title: "Listar grabaciones",
        description: "READ ONLY: listar grabaciones. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "recordingsCreate",
        exportName: "recordingsCreate",
        method: "POST",
        resource: "/recordings/create",
        title: "Crear grabaciones",
        description: "crear grabaciones. Requiere capacidad recording.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "vehicleId": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "startedAt": {
                    "type": "string",
                    "description": "Inicio de la grabación (ISO)."
                },
                "notes": {
                    "type": "string",
                    "description": "Notas."
                }
            },
            "required": [
                "vehicleId"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "recordingsChunks",
        exportName: "recordingsChunks",
        method: "POST",
        resource: "/recordings/chunks",
        title: "POST /recordings/chunks",
        description: "post /recordings/chunks. Requiere capacidad recording.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                },
                "seq": {
                    "type": "integer",
                    "description": "Número de secuencia del chunk."
                },
                "data": {
                    "type": "string",
                    "description": "Contenido del chunk en base64."
                }
            },
            "required": [
                "id",
                "id",
                "seq",
                "data"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "recordingsChunk",
        exportName: "recordingsChunk",
        method: "GET",
        resource: "/recordings/chunk",
        title: "GET /recordings/chunk",
        description: "READ ONLY: get /recordings/chunk. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "recordingsDelete",
        exportName: "recordingsDelete",
        method: "POST",
        resource: "/recordings/delete",
        title: "Eliminar grabaciones",
        description: "eliminar grabaciones. Requiere capacidad purge.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "attachmentsList",
        exportName: "attachmentsList",
        method: "GET",
        resource: "/attachments/list",
        title: "Listar adjuntos",
        description: "READ ONLY: listar adjuntos. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "attachmentsGet",
        exportName: "attachmentsGet",
        method: "GET",
        resource: "/attachments/get",
        title: "Obtener adjuntos",
        description: "READ ONLY: obtener adjuntos. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "attachmentsCreate",
        exportName: "attachmentsCreate",
        method: "POST",
        resource: "/attachments/create",
        title: "Crear adjuntos",
        description: "crear adjuntos. Requiere capacidad attachment.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "vehicleId": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "entity": {
                    "type": "string",
                    "description": "Entidad a la que se adjunta."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                },
                "kind": {
                    "type": "string",
                    "description": "photo | invoice | document | other."
                },
                "mime": {
                    "type": "string",
                    "description": "MIME type del archivo."
                },
                "data": {
                    "type": "string",
                    "description": "Contenido en base64."
                }
            },
            "required": [
                "vehicleId",
                "mime",
                "data"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "attachmentsDelete",
        exportName: "attachmentsDelete",
        method: "POST",
        resource: "/attachments/delete",
        title: "Eliminar adjuntos",
        description: "eliminar adjuntos. Requiere capacidad attachment.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "remindersList",
        exportName: "remindersList",
        method: "GET",
        resource: "/reminders/list",
        title: "Listar recordatorios",
        description: "READ ONLY: listar recordatorios. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "remindersGet",
        exportName: "remindersGet",
        method: "GET",
        resource: "/reminders/get",
        title: "Obtener recordatorios",
        description: "READ ONLY: obtener recordatorios. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "remindersCreate",
        exportName: "remindersCreate",
        method: "POST",
        resource: "/reminders/create",
        title: "Crear recordatorios",
        description: "crear recordatorios. Requiere capacidad vehicle.write.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "remindersUpdate",
        exportName: "remindersUpdate",
        method: "POST",
        resource: "/reminders/update",
        title: "Actualizar recordatorios",
        description: "actualizar recordatorios. Requiere capacidad vehicle.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "remindersAck",
        exportName: "remindersAck",
        method: "POST",
        resource: "/reminders/ack",
        title: "POST /reminders/ack",
        description: "post /reminders/ack. Requiere capacidad vehicle.read.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "remindersCancel",
        exportName: "remindersCancel",
        method: "POST",
        resource: "/reminders/cancel",
        title: "POST /reminders/cancel",
        description: "post /reminders/cancel. Requiere capacidad vehicle.write.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "notificationsList",
        exportName: "notificationsList",
        method: "GET",
        resource: "/notifications/list",
        title: "Listar notificaciones",
        description: "READ ONLY: listar notificaciones. Requiere capacidad admin.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "notificationsGet",
        exportName: "notificationsGet",
        method: "GET",
        resource: "/notifications/get",
        title: "Obtener notificaciones",
        description: "READ ONLY: obtener notificaciones. Requiere capacidad admin.",
        schemaIn: {
            "type": "object",
            "properties": {
                "q": {
                    "type": "string",
                    "description": "Texto libre de búsqueda."
                },
                "limit": {
                    "type": "integer",
                    "description": "Máximo de resultados (1-200)."
                },
                "offset": {
                    "type": "integer",
                    "description": "Desplazamiento."
                },
                "count": {
                    "type": "string",
                    "description": "1 para incluir el total."
                },
                "vehicle": {
                    "type": "string",
                    "description": "UUID del vehículo."
                },
                "location": {
                    "type": "string",
                    "description": "UUID de la ubicación."
                },
                "from": {
                    "type": "string",
                    "description": "Fecha ISO inicial."
                },
                "to": {
                    "type": "string",
                    "description": "Fecha ISO final."
                },
                "status": {
                    "type": "string",
                    "description": "Estado del registro."
                },
                "all": {
                    "type": "string",
                    "description": "1 para incluir inactivos (catálogos)."
                },
                "since": {
                    "type": "integer",
                    "description": "Cursor seq del último cambio aplicado."
                },
                "entity": {
                    "type": "string",
                    "description": "Tipo de entidad (vehicle, customer...)."
                },
                "entityId": {
                    "type": "string",
                    "description": "UUID de la entidad."
                }
            },
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "notificationsRetryFailed",
        exportName: "notificationsRetryFailed",
        method: "POST",
        resource: "/notifications/retry-failed",
        title: "POST /notifications/retry-failed",
        description: "post /notifications/retry-failed. Requiere capacidad admin.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "notificationsTest",
        exportName: "notificationsTest",
        method: "POST",
        resource: "/notifications/test",
        title: "POST /notifications/test",
        description: "post /notifications/test. Requiere capacidad admin.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "billingPlansList",
        exportName: "billingPlansList",
        method: "GET",
        resource: "/billing/plans",
        title: "GET /billing/plans",
        description: "READ ONLY: get /billing/plans.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "billingSubscription",
        exportName: "billingSubscription",
        method: "GET",
        resource: "/billing/subscription",
        title: "GET /billing/subscription",
        description: "READ ONLY: get /billing/subscription. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "billingUsage",
        exportName: "billingUsage",
        method: "GET",
        resource: "/billing/usage",
        title: "GET /billing/usage",
        description: "READ ONLY: get /billing/usage. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "adminUsage",
        exportName: "adminUsage",
        method: "GET",
        resource: "/admin/usage",
        title: "GET /admin/usage",
        description: "READ ONLY: get /admin/usage. Requiere capacidad audit.read.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "billingCheckout",
        exportName: "billingCheckout",
        method: "POST",
        resource: "/billing/checkout",
        title: "POST /billing/checkout",
        description: "post /billing/checkout. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "billingWebhook",
        exportName: "billingWebhook",
        method: "POST",
        resource: "/billing/webhook",
        title: "POST /billing/webhook",
        description: "post /billing/webhook.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "billingInvoicesList",
        exportName: "billingInvoicesList",
        method: "GET",
        resource: "/billing/invoices",
        title: "GET /billing/invoices",
        description: "READ ONLY: get /billing/invoices. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "properties": {},
            "additionalProperties": false
        },
        mcp: true,
    },
    {
        key: "billingSubscriptionCancel",
        exportName: "billingSubscriptionCancel",
        method: "POST",
        resource: "/billing/subscription/cancel",
        title: "POST /billing/subscription/cancel",
        description: "post /billing/subscription/cancel. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "UUID del registro."
                }
            },
            "required": [
                "id"
            ],
            "additionalProperties": true
        },
        mcp: false,
    },
    {
        key: "billingSubscriptionReactivate",
        exportName: "billingSubscriptionReactivate",
        method: "POST",
        resource: "/billing/subscription/reactivate",
        title: "POST /billing/subscription/reactivate",
        description: "post /billing/subscription/reactivate. Requiere capacidad org.update.",
        schemaIn: {
            "type": "object",
            "additionalProperties": true
        },
        mcp: false,
    },
];

/** Endpoint MCP que publica las operaciones marcadas con `mcp: true`. */
export const MCP_ENDPOINT = {
    key: 'mcp_server',
    method: 'POST',
    resource: '/mcp/server',
    handler: 'MCP',
    title: 'Garage MCP server',
    description: 'MCP gateway para las herramientas del taller.',
    code: '',
    access: 0,
    timeout: 30,
};

/** AppVar declaradas por la app (valores se inyectan en el build o en el install). */
export const APP_VARS = [
    {
        name: '$_VAR_GARAGE_DB_URL',
        type: 'string',
        note: 'Cadena de conexión Postgres de la base EXCLUSIVA del taller (no la de OpenFusionAPI).',
    },
    {
        name: '$_VAR_GARAGE_JWT_KEY',
        type: 'string',
        note: 'Clave HS256 con la que Garage firma sus propios tokens de sesión.',
    },
    {
        name: '$_VAR_GARAGE_JOB_TOKEN',
        type: 'string',
        note: 'Token que protege db/init, el seed demo y las tareas programadas.',
    },
    {
        name: '$_VAR_GARAGE_JWT_TTL',
        type: 'string',
        note: 'Duración del token de sesión en segundos (por defecto 43200).',
    },
    {
        name: '$_VAR_GARAGE_BUILD',
        type: 'string',
        note: 'Versión visible del backend/PWA de taller.',
    },
    {
        name: '$_VAR_GARAGE_PERSONAL_PWA_URL',
        type: 'string',
        note: 'URL de la PWA personal (GitHub Pages) que se muestra en enlaces de emparejamiento.',
    },
    {
        name: '$_VAR_GARAGE_ALLOW_REGISTRATION',
        type: 'string',
        note: 'true|false: permite el registro público de talleres (por defecto false).',
    },
    {
        name: '$_VAR_GARAGE_CORS_ORIGINS',
        type: 'string',
        note: 'Orígenes CORS adicionales separados por comas (la plataforma ya declara los suyos).',
    },
    {
        name: '$_VAR_GARAGE_SEED_DEMO',
        type: 'string',
        note: 'true: db/init crea además los datos demo para e2e.',
    },
    {
        name: '$_VAR_GARAGE_APP_BASE_URL',
        type: 'string',
        note: 'URL pública de la app (enlaces en correos y checkout).',
    },
    {
        name: '$_VAR_GARAGE_SMTP_HOST',
        type: 'string',
        note: 'SMTP global opcional para notificaciones (con GARAGE_SMTP_PORT).',
    },
    {
        name: '$_VAR_GARAGE_SMTP_PORT',
        type: 'string',
        note: 'Puerto SMTP global.',
    },
    {
        name: '$_VAR_GARAGE_SMTP_SECURE',
        type: 'string',
        note: 'true|false: TLS implícito (465).',
    },
    {
        name: '$_VAR_GARAGE_SMTP_USER',
        type: 'string',
        note: 'Usuario SMTP global.',
    },
    {
        name: '$_VAR_GARAGE_SMTP_PASS',
        type: 'string',
        note: 'Contraseña SMTP global.',
    },
    {
        name: '$_VAR_GARAGE_SMTP_FROM',
        type: 'string',
        note: 'Remitente SMTP global.',
    },
];
