/**
 * @param {import('../shared/types.js').User} user
 * @returns {Promise<string>}
 */
function f(user) {
  return Promise.resolve(user.name);
}

/**
 * @typedef {{ readonly id: number, host?: string }} Config
 * @property {boolean} [debug=false] Enable debug logging
 * @param {string | number} [opts.name="a"] - User name
 * @param {(x: number) => void} cb
 * @param {...string} args
 * @throws {Error} on failure
 * @see user@example.com or {@link Config#host label} and {@link https://example.com site}
 */
const run = (opts, cb, ...args) => cb(args.length);

/* @param {string} plainBlock */
/**/
/*** @param {string} banner ***/
/** Plain doc comment without tags. */
