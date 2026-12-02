all: app
	$(CC) -o $@ $< "$(FLAGS)"
	echo $$(pwd) $$HOME
