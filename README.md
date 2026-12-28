# JMRI Status

JMRI Status is a small, accessible status page for a model railway computer. It is designed to run on a Raspberry Pi beside JMRI and explain the next action in plain language. The Node.js server serves the page and checks JMRI when the page requests status; it does not start JMRI at boot.

## Run locally

```bash
npm start
```

Open `http://localhost:3000` on the Pi, or `http://<pi-address>:3000` from another device on the same network.

## Raspberry Pi installation and automatic startup

The included systemd unit runs the status page as the unprivileged `jmri-status` account. Enabling the unit makes systemd start it on every boot. The app listens on port 3000 on all network interfaces, so use it only on a trusted network or restrict access with your firewall.

1. Install Node.js 18 or later and npm. On the Raspberry Pi image's Debian/Raspberry Pi OS base, run:

   ```bash
   sudo apt update
   sudo apt install -y nodejs npm
   node --version
   npm --version
   command -v node
   ```

   If `node --version` is below 18, the image's `apt` source is too old for this project. For the 32-bit ARM (`armhf`) image, install the official ARMv7 Node.js build (the archive includes npm):

   ```bash
   cd /tmp
   curl -fLO https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-armv7l.tar.xz
   sudo tar -xJf node-v22.24.0-linux-armv7l.tar.xz -C /usr/local --strip-components=1
   /usr/local/bin/node --version
   /usr/local/bin/npm --version
   ```

   Use a current Node.js 22.x ARMv7 archive from [nodejs.org](https://nodejs.org/en/download) if that exact release is no longer current. This project has no production npm dependencies, so `npm install` is not required. The systemd service runs `node` directly; npm is only needed for commands such as `npm start` and `npm test`.
2. Install the app in `/opt/jmri-status`:

   ```bash
   sudo git clone https://github.com/counterfitninja/jmri-status.git /opt/jmri-status
   ```

   If you already have a checkout, copy its files to that directory instead.
3. Create the service account and install the unit. If the account already exists, skip the `useradd` command:

   ```bash
   sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin jmri-status
   sudo install -m 0644 /opt/jmri-status/deploy/systemd/jmri-status.service /etc/systemd/system/jmri-status.service
   ```

   If `command -v node` did not return `/usr/bin/node`, edit `ExecStart` in `/etc/systemd/system/jmri-status.service` to use the returned absolute path.
4. (Optional) Configure JMRI connection settings in `/etc/default/jmri-status`:

   ```bash
   sudo nano /etc/default/jmri-status
   ```

   Add only the settings that differ from the defaults, for example:

   ```ini
   JMRI_BASE_URL=http://127.0.0.1:12080
   JMRI_HEALTH_PATH=/json/hello
   JMRI_STATUS_PATH=
   JMRI_MODE=
   JMRI_CONNECTION_URL=
   PORT=3000
   ```

5. Enable and start the service:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now jmri-status.service
   sudo systemctl status jmri-status.service
   ```

   `enable` arranges for systemd to start the service at each normal boot; `--now` starts it immediately without waiting for the next reboot. After startup, open `http://<pi-address>:3000` from a device on the same network. Find the Pi address with `hostname -I`.

To check logs or control the service:

```bash
sudo journalctl -u jmri-status.service -f
sudo systemctl restart jmri-status.service
sudo systemctl stop jmri-status.service
sudo systemctl disable jmri-status.service
```

The page checks JMRI when it opens and every 15 seconds while open. It queries JMRI's JSON API for configured connection and power information to display the LocoNet connection name/type and detect simulator configurations. This is the JMRI driver/connection type, not necessarily the firmware version of the physical interface. The status service is ordered after `network-online.target`, but it does not start JMRI. If JMRI starts later or is unavailable during boot, the status page still starts and reports the current connection state on its next check.

For an update to a Git checkout in `/opt/jmri-status`, pull the new version and restart the service:

```bash
sudo git -C /opt/jmri-status pull
sudo systemctl restart jmri-status.service
```

## JMRI connection settings

By default the app checks the JMRI web server at `http://127.0.0.1:12080` using `/json/hello`. Put settings in `/etc/default/jmri-status` for systemd:

```ini
JMRI_BASE_URL=http://127.0.0.1:12080
JMRI_HEALTH_PATH=/json/hello
JMRI_STATUS_PATH=
JMRI_MODE=
```

For a manual shell run, export the settings before `npm start`, for example `export JMRI_BASE_URL=http://127.0.0.1:12080`.

The page identifies a LocoNet simulator from the connection name, description, or JMRI connection type. If JMRI reports a simulator, the page tells you to turn on YAMORC, wait about 10 seconds, and then restart JMRI. The restart button asks for confirmation before sending the restart request.

`JMRI_CONNECTION_URL` is optional. If JMRI provides a reconnect endpoint, set it to that URL; **Check again** will POST to it. Without it, **Check again** refreshes the status and explains when a JMRI restart is the next step.

## Enable restart through the JMRI JSON API

JMRI 5.19.2 and later provide a JSON API to restart JMRI itself. The dashboard signs in to JMRI when the restart button is pressed and calls that API; it does not reboot the Raspberry Pi. JMRI must be started by a launcher script that restarts the application after the API request.

1. In JMRI, enable its permission system and create a non-guest account for the dashboard. Grant that account the **Restart JMRI remotely** permission. Use a strong, unique password. Do not put the default administrator password in the dashboard configuration. See [JMRI's JSON API permission and session documentation](https://www.jmri.org/help/en/html/web/JsonServlet.shtml#session_passwords).
2. Add the account credentials to `/etc/default/jmri-status`:

   ```ini
   JMRI_API_USERNAME=jmri-status
   JMRI_API_PASSWORD=replace-with-the-account-password
   ```

3. Protect the environment file, then restart the dashboard service:

   ```bash
   sudo chown root:root /etc/default/jmri-status
   sudo chmod 600 /etc/default/jmri-status
   sudo systemctl restart jmri-status.service
   ```

The restart button remains disabled until credentials are configured. The dashboard keeps credentials on the Pi; they are not sent to the browser. JMRI login and restart requests use the configured JMRI base URL, which defaults to loopback. Do not expose either web server to an untrusted network.

For installations where JMRI is managed by a systemd service instead, `JMRI_RESTART_COMMAND` and `JMRI_RESTART_ARGS` can still be configured to restart only that service. Do not use this systemd option for M Steve Todd's image, which starts PanelPro from the desktop session.

## Development

Run the tests and start the server with:
```bash
npm test
npm start
```
