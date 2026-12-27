# JMRI Status

JMRI Status is a small, accessible status page for a model railway computer. It is designed to run on the Raspberry Pi beside JMRI and explain the next action in plain language.

## Run it

```bash
npm start
```

Open `http://raspberry-pi.local:3000` from a phone, tablet, or computer on the same network.

The service defaults to the JMRI web server at `http://127.0.0.1:12080`. Configure a different address with environment variables:

```bash
JMRI_BASE_URL=http://127.0.0.1:12080
JMRI_HEALTH_PATH=/json/hello
JMRI_STATUS_PATH=
JMRI_MODE=
PORT=3000
```

If your JMRI status endpoint reports the active mode, set `JMRI_STATUS_PATH` to that endpoint. The page treats values such as `simulation`, `simulator`, or `virtual` as needing attention. If the endpoint does not report a mode, `JMRI_MODE=simulation` can be used as a simple fixed override.

## Enable the restart button

The restart action is deliberately disabled until it is explicitly configured. On a Raspberry Pi running JMRI as a systemd service, use:

```bash
JMRI_RESTART_COMMAND=systemctl
JMRI_RESTART_ARGS='["restart","jmri.service"]'
```

The account running this service must be allowed to restart only that service through `sudoers`. Do not run the status page as root.

If the JMRI installation exposes a reconnect endpoint, it can be used by setting:

```bash
JMRI_CONNECTION_URL=http://127.0.0.1:12080/your/reconnect/path
```

Without that optional endpoint, **Check again** refreshes the status and explains when a JMRI restart is the next step.

## Development

```bash
npm test
npm start
```
