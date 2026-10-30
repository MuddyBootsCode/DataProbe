set working-directory := "."

# Install locked dependencies, generate real demo data, and start the selected host.
start mode="desktop":
    python3 scripts/start.py {{mode}}

# Build the macOS app bundle and add its development shortcut to Desktop.
start-with-icon:
    python3 scripts/start.py desktop --desktop-icon

stop:
    python3 scripts/start.py stop

build:
    python3 scripts/check.py build

test:
    python3 scripts/check.py test

lint:
    python3 scripts/check.py lint

smoke:
    python3 scripts/smoke.py
