/**
 * Envuelve el bundle IIFE de una operación en el contrato de OpenFusionAPI.
 *
 * Lo usan `src/build.mjs` (para generar el backup) y `tests/sandbox.test.js`
 * (para ejecutar el mismo código dentro de un `vm` que imita al sandbox), de
 * modo que la prueba verifica exactamente el artefacto que se despliega.
 */
export const wrap = (bundle, exportName) => `
/* ==== obd2-garage:${exportName} (generado por src/build.mjs) ==== */
${bundle}
try {
  const __garage_context = {
    request,
    sequelize,
    vars: (typeof $_APP_VARS_ !== 'undefined' ? $_APP_VARS_ : {}),
    env: (typeof $_ENV_ !== 'undefined' ? $_ENV_ : null),
  };
  const __garage_result = await __garage_op[${JSON.stringify(exportName)}](__garage_context);
  if (__garage_result && __garage_result.binary) {
    // Respuesta binaria (descarga de adjuntos): cabeceras + cuerpo en crudo.
    $_CUSTOM_HEADERS_ = __garage_result.headers || {};
    $_RETURN_DATA_ = __garage_result.body;
  } else if (__garage_result && typeof __garage_result === 'object'
    && ('status' in __garage_result || 'body' in __garage_result)) {
    // Forma de runGarageRoute: { status, headers, body }.
    $_RETURN_STATUS_ = __garage_result.status;
    $_RETURN_DATA_ = __garage_result.body;
  } else {
    // Operaciones de mantenimiento (dbInit, seedDemo) que devuelven el cuerpo.
    $_RETURN_DATA_ = __garage_result;
  }
} catch (__garage_error) {
  const status = Number(__garage_error && __garage_error.status);
  const isValidation = __garage_error && __garage_error.name === 'ValidationError';
  const publicData = {
    code: (__garage_error && __garage_error.code) || (isValidation ? 'validation' : 'internal_error'),
  };
  if (__garage_error && __garage_error.fields) publicData.fields = __garage_error.fields;
  $_EXCEPTION_({
    message: (__garage_error && __garage_error.message) || 'Error interno de Garage',
    statusCode: status >= 400 && status <= 599 ? status : (isValidation ? 400 : 500),
    data: { public: publicData, log: { name: __garage_error && __garage_error.name } },
  });
}
`;
