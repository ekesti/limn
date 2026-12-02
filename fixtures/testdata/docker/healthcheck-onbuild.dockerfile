HEALTHCHECK --interval=30s CMD curl -f http://localhost/ || exit 1
HEALTHCHECK NONE
ONBUILD RUN echo "hi"
ARG VER=1.0
