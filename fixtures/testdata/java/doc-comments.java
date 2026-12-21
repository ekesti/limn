/**
 * Formats a user entry.
 *
 * @param <T> payload type
 * @param name the name {@link Foo} and {@link Foo#bar baz}
 * @throws java.io.IOException if writing fails
 * @return {@code null} when missing, see {@inheritDoc}
 */
public final class Formatter<T> {
    /* @param ignored plain block comment */
    public String format(String name) {
        return name;
    }
}
