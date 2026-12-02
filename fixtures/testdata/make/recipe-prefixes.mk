all:
	@echo hi
	-rm -f $(OBJS)
	@-rm -f a
	+make sub
