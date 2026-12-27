/**
 * Adaptador Postgres sobre una instancia de Sequelize inyectada.
 *
 * En OpenFusionAPI el sandbox ya expone `sequelize` (la instancia de la
 * plataforma) y su constructor en `sequelize.Sequelize`. El build del endpoint
 * pasa ambos a este adaptador; no importa `pg` ni abre conexiones fuera de la
 * librería que la plataforma ya provee.
 *
 * El SQL del núcleo usa `?`; Sequelize los convierte a `$n` con
 * `replacements`, así que las mismas consultas funcionan en SQLite.
 *
 * Las consultas de un mismo adaptador se serializan sobre una única conexión:
 * `pg` rechaza (y avisa) si se le lanza otra consulta mientras la anterior
 * sigue en vuelo. Cada request abre su propio adaptador, así que serializar
 * aquí no reduce el paralelismo entre requests.
 *
 * La transacción activa se guarda en el propio adaptador (no en
 * `node:async_hooks`): el sandbox de OpenFusionAPI no expone `require` ni
 * `import()`, y cada request tiene su adaptador privado, así que un campo
 * mutable es suficiente y seguro.
 */
const normalizeSql = (sql) => String(sql).replace(/\bBLOB\b/gi, 'BYTEA');

/** Cola de promesas: ejecuta `fn` cuando la anterior terminó, con éxito o no. */
function makeRunner() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn, fn);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };
}

export function createPostgresAdapter(sequelizeModule, { url, logging = false, pool } = {}) {
  const Sequelize = sequelizeModule?.Sequelize ?? sequelizeModule;
  if (typeof Sequelize !== 'function') {
    throw new Error('createPostgresAdapter requiere un módulo/constructor de Sequelize');
  }
  if (!url) throw new Error('createPostgresAdapter requiere url');

  const connection = new Sequelize(url, {
    logging,
    pool: pool ?? { max: 2, min: 0 },
  });

  const run = makeRunner();

  /** Transacción activa de este adaptador (una por request). */
  let current = null;

  const makeStatement = (runner, sql, transaction) => {
    const text = normalizeSql(sql);
    return {
      all: (...params) => runner(async () => {
        const [rows] = await connection.query(text, { replacements: params, transaction });
        return rows;
      }),
      get: (...params) => runner(async () => {
        const [rows] = await connection.query(text, { replacements: params, transaction });
        return rows[0];
      }),
      run: (...params) => runner(async () => {
        const [, metadata] = await connection.query(text, { replacements: params, transaction });
        return { changes: metadata?.rowCount ?? 0 };
      }),
    };
  };

  const statementFor = (sql) => makeStatement(
    current?.runner ?? run,
    sql,
    current?.tx,
  );

  const runSql = (sql) => (current?.runner ?? run)(
    () => connection.query(normalizeSql(sql), { transaction: current?.tx }),
  );

  const adapter = {
    dialect: 'postgres',
    raw: connection,
    prepare(sql) {
      return statementFor(sql);
    },
    exec(sql) {
      return runSql(sql);
    },
    transaction(fn) {
      if (current) {
        // Ya estamos dentro de una transacción: reutilizarla (no anidar BEGIN).
        return fn(adapter);
      }
      return run(() => connection.transaction(async (tx) => {
        // Cola propia de la transacción: no puede esperar a la cola externa
        // porque esta transacción ya se está ejecutando dentro de ella.
        const txRun = makeRunner();
        const previous = current;
        current = { runner: txRun, tx };
        const scoped = {
          dialect: 'postgres',
          prepare(sql) {
            return makeStatement(txRun, sql, tx);
          },
          exec(sql) {
            return txRun(() => connection.query(normalizeSql(sql), { transaction: tx }));
          },
          transaction: (inner) => inner(scoped),
        };
        try {
          return await fn(scoped);
        } finally {
          current = previous;
        }
      }));
    },
    close() {
      return connection.close();
    },
  };

  return adapter;
}
