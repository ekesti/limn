/**
 * Token bucket helper.
 * @param {{
 *   capacity?: number,
 *   now?: () => number
 * }} [opts]
 * @param name bare parameter name
 * @returns {Promise<boolean>}
 */
export async function check(opts: { capacity?: number }, name: string): Promise<boolean> {
  return Boolean(opts.capacity && name);
}

/* @param {string} notADocComment */
