/**
 * Looks up a cached item.
 *
 * @param[name] key to look up
 * @property[size] entry count
 * @throws[IllegalStateException] when closed
 * @see {@link Cache}
 */
class Cache(val size: Int) {
    /* @param ignored plain block comment */
    fun get(name: String): String? = name
}
