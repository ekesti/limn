/**
 * @brief Adds two integers.
 * \param a first
 * \param[in,out] b second
 * \retval EINVAL on overflow
 * Escapes \t \0 \x1f stay comment while \c NULL and \n are commands.
 */
int add(int a, int *b) {
    /* \param ignored plain block comment */
    return a + *b;
}

struct Counter {
    /** @brief current value */
    int count; /**< \brief trailing doc */
};
