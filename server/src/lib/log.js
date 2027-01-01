const RANK = { debug: 10, info: 20, warn: 30, error: 40 };

function fmt(x) {
  if (x === undefined) return '';
  if (x instanceof Error) return x.stack || x.message;
  try {
    const s = typeof x === 'string' ? x : JSON.stringify(x);
    return s === undefined ? '' : s;
  } catch {
    return String(x);
  }
}

export function createLogger(level = 'info') {
  const min = RANK[level] ?? RANK.info;
  const write = (lvl, msg, extra) => {
    if (RANK[lvl] < min) return;
    const line = `${new Date().toISOString()} ${lvl.toUpperCase()} ${msg}`;
    const stream = lvl === 'error' || lvl === 'warn' ? console.error : console.log;
    const tail = fmt(extra);
    tail ? stream(`${line} ${tail}`) : stream(line);
  };
  return {
    debug: (m, e) => write('debug', m, e),
    info: (m, e) => write('info', m, e),
    warn: (m, e) => write('warn', m, e),
    error: (m, e) => write('error', m, e),
    child: () => createLogger(level),
  };
}
