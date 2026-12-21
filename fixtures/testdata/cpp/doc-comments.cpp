/**
 * @brief Copies a buffer.
 * @tparam T element type
 * \param [in, out] buf target buffer
 * \p buf must not be null.
 * \throws std::runtime_error on failure
 * @return bytes written
 */
template <typename T>
int copy_buf(T *buf) {
    /* \param ignored plain block comment */
    return buf != nullptr ? 1 : 0;
}
