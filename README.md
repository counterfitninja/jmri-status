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

   If `node --version` is below 18, install a newer Node.js release before continuing. This project has no production npm dependencies, so `npm install` is not required. The systemd service runs `node` directly; npm is only needed for commands such as `npm start` and `npm test`.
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

The page checks JMRI when it opens and every 15 seconds while open. The status service is ordered after `network-online.target`, but it does not start JMRI. If JMRI is managed by a systemd unit and should start first, add `After=<your-jmri-unit>.service` to the status unit's `[Unit]` section. Add `Wants=<your-jmri-unit>.service` as well only if you want systemd to start that JMRI unit as a dependency. If JMRI starts later or is unavailable during boot, the status page still starts and reports the current connection state on its next check.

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

If your JMRI status endpoint reports the active mode or connection, set `JMRI_STATUS_PATH` to that endpoint. The app looks for `mode`, `jmriMode`, or `operatingMode`, and `connection`, `connectionState`, or `jmriConnection`, at the top level or inside a `data` object. Values containing `simulation`, `simulator`, `virtual`, or `dummy` are treated as simulation and need attention. If no endpoint reports the mode, `JMRI_MODE=simulation` can be used as a fixed override.

`JMRI_CONNECTION_URL` is optional. If JMRI provides a reconnect endpoint, set it to that URL; **Check again** will POST to it. Without it, **Check again** refreshes the status and explains when a JMRI restart is the next step.

## Optional: enable the JMRI restart button

Restart is disabled unless `JMRI_RESTART_COMMAND` is configured. Only enable it if JMRI runs as a systemd service and you have configured a narrowly scoped permission for the `jmri-status` account. Do not run the web app as root.

**M Steve Todd's RPi-JMRI image is different:** its published setup autostarts PanelPro from the `pi` desktop session, not from a `jmri.service`. The image documentation describes JMRI Web Server extensions for **Restart RPi** and **Shutdown RPi**; those are whole-computer actions, not a JMRI-only restart. It also publishes a [`PanelPro_autoIdentify.sh` launcher](https://mstevetodd.com/sites/default/files/config_files/PanelPro_autoIdentify.sh), which detects attached hardware and starts a matching PanelPro profile. It does not stop an already-running JMRI process, so do not use it as a restart command. The generic sudoers/systemd recipe below does not apply to that image. A safe JMRI-only restart needs the actual image's process/session setup or the extension endpoint details; the public setup page does not document either.

First, confirm the JMRI unit name and systemctl path. Then create a sudoers drop-in with `sudo visudo -f /etc/sudoers.d/jmri-status` (replace `jmri.service` if your service has another name) and add this exact rule:

```text
jmri-status ALL=(root) NOPASSWD: /usr/bin/systemctl restart jmri.service
```

Configure the status service's `/etc/default/jmri-status` with the matching unit name:

```ini
JMRI_RESTART_COMMAND=/usr/bin/sudo
JMRI_RESTART_ARGS="[\"-n\",\"/usr/bin/systemctl\",\"restart\",\"jmri.service\"]"
```

Use the absolute paths reported by `command -v sudo` and `command -v systemctl` if they differ. The `-n` option makes the action fail rather than prompt for a password. The sudoers rule should permit only restarting the JMRI unit—not arbitrary commands or other services. Apply changes with `sudo systemctl restart jmri-status.service`. Leave restart unconfigured if you do not need this button.

## Development

Run the tests and start the server with:
```bash
npm test
npm start
```
