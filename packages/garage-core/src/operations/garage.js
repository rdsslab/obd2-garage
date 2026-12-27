/**
 * OPERACIONES DE GARAGE — ARCHIVO GENERADO (node src/gen-operations.mjs).
 *
 * Cada endpoint nativo de OpenFusionAPI se empaqueta como un export con nombre
 * estable. El cuerpo es un wrapper fino sobre `runGarageRoute`: la lógica de
 * negocio vive en `packages/garage-core/src/app/` (dominio compartido, probado
 * con las suites de `test/app/`).
 *
 * No editar a mano: regenerar con `node apps/obd2-garage/src/gen-operations.mjs`.
 */
import { runGarageRoute } from '../runtime/route.js';

export { dbInit, seedDemo } from './maintenance.js';

/** GET /health */
export const health = (context) => runGarageRoute(context, "GET /health");

/** POST /auth/login */
export const authLogin = (context) => runGarageRoute(context, "POST /auth/login");

/** POST /auth/register */
export const authRegister = (context) => runGarageRoute(context, "POST /auth/register");

/** GET /auth/me */
export const authMe = (context) => runGarageRoute(context, "GET /auth/me");

/** GET /orgs */
export const orgsList = (context) => runGarageRoute(context, "GET /orgs");

/** POST /orgs */
export const orgsCreate = (context) => runGarageRoute(context, "POST /orgs");

/** GET /orgs/current */
export const orgsCurrent = (context) => runGarageRoute(context, "GET /orgs/current");

/** PATCH /orgs/current · org.update */
export const orgsUpdate = (context) => runGarageRoute(context, "PATCH /orgs/current");

/** GET /locations · location.read */
export const locationsList = (context) => runGarageRoute(context, "GET /locations");

/** POST /locations · location.manage */
export const locationsCreate = (context) => runGarageRoute(context, "POST /locations");

/** PATCH /locations/:id · location.manage */
export const locationsUpdate = (context) => runGarageRoute(context, "PATCH /locations/:id");

/** DELETE /locations/:id · location.delete */
export const locationsDelete = (context) => runGarageRoute(context, "DELETE /locations/:id");

/** GET /members · member.read */
export const membersList = (context) => runGarageRoute(context, "GET /members");

/** POST /members · member.manage */
export const membersCreate = (context) => runGarageRoute(context, "POST /members");

/** PATCH /members/:id · member.manage */
export const membersUpdate = (context) => runGarageRoute(context, "PATCH /members/:id");

/** DELETE /members/:id · member.manage */
export const membersDelete = (context) => runGarageRoute(context, "DELETE /members/:id");

/** GET /customers · customer.read */
export const customersList = (context) => runGarageRoute(context, "GET /customers");

/** POST /customers · customer.create */
export const customersCreate = (context) => runGarageRoute(context, "POST /customers");

/** PATCH /customers/:id · customer.update */
export const customersUpdate = (context) => runGarageRoute(context, "PATCH /customers/:id");

/** GET /vehicles · vehicle.read */
export const vehiclesList = (context) => runGarageRoute(context, "GET /vehicles");

/** POST /vehicles · vehicle.create */
export const vehiclesCreate = (context) => runGarageRoute(context, "POST /vehicles");

/** GET /vehicles/:id · vehicle.read */
export const vehiclesGet = (context) => runGarageRoute(context, "GET /vehicles/:id");

/** PATCH /vehicles/:id · vehicle.update */
export const vehiclesUpdate = (context) => runGarageRoute(context, "PATCH /vehicles/:id");

/** DELETE /vehicles/:id · vehicle.archive */
export const vehiclesArchive = (context) => runGarageRoute(context, "DELETE /vehicles/:id");

/** GET /admin/audit · audit.read */
export const auditList = (context) => runGarageRoute(context, "GET /admin/audit");

/** POST /admin/retention/purge · purge */
export const adminRetentionPurge = (context) => runGarageRoute(context, "POST /admin/retention/purge");

/** POST /admin/business-data/purge · purge */
export const adminBusinessDataPurge = (context) => runGarageRoute(context, "POST /admin/business-data/purge");

/** GET /catalogs/fuel-types · catalog.read */
export const catalogsFuelTypesList = (context) => runGarageRoute(context, "GET /catalogs/fuel-types");

/** POST /catalogs/fuel-types · catalog.manage */
export const catalogsFuelTypesCreate = (context) => runGarageRoute(context, "POST /catalogs/fuel-types");

/** PATCH /catalogs/fuel-types/:id · catalog.manage */
export const catalogsFuelTypesUpdate = (context) => runGarageRoute(context, "PATCH /catalogs/fuel-types/:id");

/** GET /catalogs/maintenance-types · catalog.read */
export const catalogsMaintenanceTypesList = (context) => runGarageRoute(context, "GET /catalogs/maintenance-types");

/** POST /catalogs/maintenance-types · catalog.manage */
export const catalogsMaintenanceTypesCreate = (context) => runGarageRoute(context, "POST /catalogs/maintenance-types");

/** PATCH /catalogs/maintenance-types/:id · catalog.manage */
export const catalogsMaintenanceTypesUpdate = (context) => runGarageRoute(context, "PATCH /catalogs/maintenance-types/:id");

/** GET /fuel-entries · vehicle.read */
export const fuelEntriesList = (context) => runGarageRoute(context, "GET /fuel-entries");

/** POST /fuel-entries · cost.write */
export const fuelEntriesCreate = (context) => runGarageRoute(context, "POST /fuel-entries");

/** PATCH /fuel-entries/:id · cost.write */
export const fuelEntriesUpdate = (context) => runGarageRoute(context, "PATCH /fuel-entries/:id");

/** DELETE /fuel-entries/:id · cost.write */
export const fuelEntriesDelete = (context) => runGarageRoute(context, "DELETE /fuel-entries/:id");

/** GET /expenses · vehicle.read */
export const expensesList = (context) => runGarageRoute(context, "GET /expenses");

/** POST /expenses · cost.write */
export const expensesCreate = (context) => runGarageRoute(context, "POST /expenses");

/** PATCH /expenses/:id · cost.write */
export const expensesUpdate = (context) => runGarageRoute(context, "PATCH /expenses/:id");

/** DELETE /expenses/:id · cost.write */
export const expensesDelete = (context) => runGarageRoute(context, "DELETE /expenses/:id");

/** GET /maintenance-plans · vehicle.read */
export const maintenancePlansList = (context) => runGarageRoute(context, "GET /maintenance-plans");

/** POST /maintenance-plans · cost.write */
export const maintenancePlansCreate = (context) => runGarageRoute(context, "POST /maintenance-plans");

/** PATCH /maintenance-plans/:id · cost.write */
export const maintenancePlansUpdate = (context) => runGarageRoute(context, "PATCH /maintenance-plans/:id");

/** DELETE /maintenance-plans/:id · maintenance.plan.delete */
export const maintenancePlansDelete = (context) => runGarageRoute(context, "DELETE /maintenance-plans/:id");

/** GET /maintenance-records · vehicle.read */
export const maintenanceRecordsList = (context) => runGarageRoute(context, "GET /maintenance-records");

/** POST /maintenance-records · cost.write */
export const maintenanceRecordsCreate = (context) => runGarageRoute(context, "POST /maintenance-records");

/** PATCH /maintenance-records/:id · cost.write */
export const maintenanceRecordsUpdate = (context) => runGarageRoute(context, "PATCH /maintenance-records/:id");

/** DELETE /maintenance-records/:id · cost.write */
export const maintenanceRecordsDelete = (context) => runGarageRoute(context, "DELETE /maintenance-records/:id");

/** GET /vehicles/:id/timeline · vehicle.read */
export const vehiclesTimeline = (context) => runGarageRoute(context, "GET /vehicles/:id/timeline");

/** GET /vehicles/:id/metrics · vehicle.read */
export const vehiclesMetrics = (context) => runGarageRoute(context, "GET /vehicles/:id/metrics");

/** GET /vehicles/:id/cost-report · vehicle.read */
export const vehiclesCostReport = (context) => runGarageRoute(context, "GET /vehicles/:id/cost-report");

/** POST /sync/push · sync.push */
export const syncPush = (context) => runGarageRoute(context, "POST /sync/push");

/** GET /sync/pull · sync.pull */
export const syncPull = (context) => runGarageRoute(context, "GET /sync/pull");

/** GET /sync/status · sync.pull */
export const syncStatus = (context) => runGarageRoute(context, "GET /sync/status");

/** POST /vehicles/:id/pairing-code · vehicle.update */
export const vehiclesPairingCode = (context) => runGarageRoute(context, "POST /vehicles/:id/pairing-code");

/** GET /vehicle-links · vehicle.read */
export const vehicleLinksList = (context) => runGarageRoute(context, "GET /vehicle-links");

/** POST /vehicle-links/accept */
export const linksAccept = (context) => runGarageRoute(context, "POST /vehicle-links/accept");

/** GET /link/me */
export const linksMe = (context) => runGarageRoute(context, "GET /link/me");

/** PATCH /vehicle-links/:id */
export const vehicleLinksUpdate = (context) => runGarageRoute(context, "PATCH /vehicle-links/:id");

/** DELETE /vehicle-links/:id */
export const vehicleLinksDelete = (context) => runGarageRoute(context, "DELETE /vehicle-links/:id");

/** GET /dtc-events · vehicle.read */
export const dtcEventsList = (context) => runGarageRoute(context, "GET /dtc-events");

/** POST /dtc-events · dtc.write */
export const dtcEventsCreate = (context) => runGarageRoute(context, "POST /dtc-events");

/** GET /anomalies · vehicle.read */
export const anomaliesList = (context) => runGarageRoute(context, "GET /anomalies");

/** POST /anomalies · dtc.write */
export const anomaliesCreate = (context) => runGarageRoute(context, "POST /anomalies");

/** PATCH /anomalies/:id · dtc.write */
export const anomaliesUpdate = (context) => runGarageRoute(context, "PATCH /anomalies/:id");

/** GET /recordings · vehicle.read */
export const recordingsList = (context) => runGarageRoute(context, "GET /recordings");

/** POST /recordings · recording.write */
export const recordingsCreate = (context) => runGarageRoute(context, "POST /recordings");

/** POST /recordings/:id/chunks · recording.write */
export const recordingsChunks = (context) => runGarageRoute(context, "POST /recordings/:id/chunks");

/** GET /recordings/:id/chunks/:seq · vehicle.read */
export const recordingsChunk = (context) => runGarageRoute(context, "GET /recordings/:id/chunks/:seq");

/** DELETE /recordings/:id · purge */
export const recordingsDelete = (context) => runGarageRoute(context, "DELETE /recordings/:id");

/** GET /attachments · vehicle.read */
export const attachmentsList = (context) => runGarageRoute(context, "GET /attachments");

/** GET /attachments/:id · vehicle.read */
export const attachmentsGet = (context) => runGarageRoute(context, "GET /attachments/:id");

/** POST /attachments · attachment.write */
export const attachmentsCreate = (context) => runGarageRoute(context, "POST /attachments");

/** DELETE /attachments/:id · attachment.write */
export const attachmentsDelete = (context) => runGarageRoute(context, "DELETE /attachments/:id");

/** GET /reminders · vehicle.read */
export const remindersList = (context) => runGarageRoute(context, "GET /reminders");

/** GET /reminders/:id · vehicle.read */
export const remindersGet = (context) => runGarageRoute(context, "GET /reminders/:id");

/** POST /reminders · vehicle.write */
export const remindersCreate = (context) => runGarageRoute(context, "POST /reminders");

/** PATCH /reminders/:id · vehicle.write */
export const remindersUpdate = (context) => runGarageRoute(context, "PATCH /reminders/:id");

/** POST /reminders/:id/ack · vehicle.read */
export const remindersAck = (context) => runGarageRoute(context, "POST /reminders/:id/ack");

/** POST /reminders/:id/cancel · vehicle.write */
export const remindersCancel = (context) => runGarageRoute(context, "POST /reminders/:id/cancel");

/** GET /notifications · admin */
export const notificationsList = (context) => runGarageRoute(context, "GET /notifications");

/** GET /notifications/:id · admin */
export const notificationsGet = (context) => runGarageRoute(context, "GET /notifications/:id");

/** POST /notifications/retry-failed · admin */
export const notificationsRetryFailed = (context) => runGarageRoute(context, "POST /notifications/retry-failed");

/** POST /notifications/test · admin */
export const notificationsTest = (context) => runGarageRoute(context, "POST /notifications/test");

/** GET /billing/plans */
export const billingPlansList = (context) => runGarageRoute(context, "GET /billing/plans");

/** GET /billing/subscription · org.update */
export const billingSubscription = (context) => runGarageRoute(context, "GET /billing/subscription");

/** GET /billing/usage · org.update */
export const billingUsage = (context) => runGarageRoute(context, "GET /billing/usage");

/** GET /admin/usage · audit.read */
export const adminUsage = (context) => runGarageRoute(context, "GET /admin/usage");

/** POST /billing/checkout · org.update */
export const billingCheckout = (context) => runGarageRoute(context, "POST /billing/checkout");

/** POST /billing/webhook */
export const billingWebhook = (context) => runGarageRoute(context, "POST /billing/webhook");

/** GET /billing/invoices · org.update */
export const billingInvoicesList = (context) => runGarageRoute(context, "GET /billing/invoices");

/** POST /billing/subscription/cancel · org.update */
export const billingSubscriptionCancel = (context) => runGarageRoute(context, "POST /billing/subscription/cancel");

/** POST /billing/subscription/reactivate · org.update */
export const billingSubscriptionReactivate = (context) => runGarageRoute(context, "POST /billing/subscription/reactivate");
