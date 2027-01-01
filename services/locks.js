/* Kolejka na klucz: operacje jednego gracza wykonują się po kolei, więc dwa równoczesne zapisy
   (telefon i komputer) nie zostawią dwóch Jokerów. Wystarcza przy jednej instancji serwera. */
const tails = new Map();

async function withLock(key, fn) {
    const before = tails.get(key) || Promise.resolve();
    const run = before.then(fn, fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    try { return await run; } finally { if (tails.get(key) === tail) tails.delete(key); }
}

module.exports = { withLock };
