// Tiny chainable stand-in for the Supabase client, for service tests.
// handlers.tables[name](ops) → { data, error, count }; handlers.rpc[name](args) → { data, error }.
// `ops` records the chain, e.g. [['select','id'],['eq','topic_key','x'],['maybeSingle']].
export function fakeDb(handlers) {
  const calls = [];
  const builder = (table) => {
    const ops = [];
    const b = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            const res = Promise.resolve().then(
              () => handlers.tables?.[table]?.(ops) ?? { data: null, error: null },
            );
            calls.push({ table, ops });
            return res.then.bind(res);
          }
          return (...args) => {
            ops.push([prop, ...args]);
            return b;
          };
        },
      },
    );
    return b;
  };
  return {
    calls,
    client: {
      from: (t) => builder(t),
      rpc: async (name, args) => handlers.rpc?.[name]?.(args) ?? { data: null, error: null },
    },
  };
}
export const opArg = (ops, op, col) => ops.find((o) => o[0] === op && o[1] === col)?.[2];
export const hasOp = (ops, op) => ops.some((o) => o[0] === op);
