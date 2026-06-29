# traffic_monitor Makefile

CC ?= gcc
CFLAGS ?= -O2 -Wall
CPPFLAGS ?=
LDFLAGS ?=
LDLIBS ?= -lpcap -lpthread
TARGET = traffic_monitor
SRC = traffic_monitor.c

all: $(TARGET)

$(TARGET): $(SRC)
	$(CC) $(CPPFLAGS) $(CFLAGS) $(LDFLAGS) -o $(TARGET) $(SRC) $(LDLIBS)

clean:
	rm -f $(TARGET)
