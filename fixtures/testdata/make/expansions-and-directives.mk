SRC := $(wildcard *.c)
OBJ = $(patsubst %.c,%.o,$(SRC))
ALT = ${filter-out %.h,${SRC}}
SUB = $(SRC:.c=.o)
VAR_DIR = $(dir) $(dir src/a.c)
define HELP
text $(X)
endef
export PATH
unexport FOO
override CFLAGS += -O2
