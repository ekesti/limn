CC := gcc
CFLAGS += -O2
build: main.c
	$(CC) main.c
