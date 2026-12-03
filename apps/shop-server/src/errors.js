/**
 * Errores HTTP del taller. Toda respuesta de error lleva
 * `{ error, code, trace_id }` (y `fields` si es validación), como pide el
 * catálogo de endpoints.
 */
export class HttpError extends Error {
    constructor(status, code, message, fields = undefined) {
        super(message ?? code);
        this.name = 'HttpError';
        this.status = status;
        this.code = code;
        this.fields = fields;
    }
}

export const unauthorized = (message = 'Autenticación requerida') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'No autorizado') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Recurso no encontrado') => new HttpError(404, 'not_found', message);
export const conflict = (message = 'Conflicto', code = 'conflict') => new HttpError(409, code, message);
export const badRequest = (message = 'Solicitud inválida', fields) => new HttpError(400, 'bad_request', message, fields);
export const payloadTooLarge = (message = 'Cuerpo demasiado grande') => new HttpError(413, 'payload_too_large', message);
export const tooManyRequests = (message = 'Demasiadas solicitudes') => new HttpError(429, 'rate_limited', message);
