# Home internet over an SSH tunnel

`ssh -R 18080` from the person's computer opens a SOCKS5 proxy on the server at `127.0.0.1:18080`. Pages from GeckIt on the server leave through the person's home connection. Nothing opens on the home network, and only the server itself reaches the port.

## Prerequisites

- The person can SSH to the server with a key: `ssh <user>@<server>` logs in without a password.
- OpenSSH 7.6 or newer (`ssh -V`); built into macOS, Linux and Windows 10 1809+.
- The computer stays awake while the proxy is needed.

## Commands

Options for every system: `-o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes`, written as `<keep>` below.

- macOS: `caffeinate -s ssh -N -R 18080 <keep> <user>@<server>`. `caffeinate` keeps the Mac awake. For automatic reconnects, `brew install autossh` and use `autossh -M 0` in place of `ssh`.
- Linux: `autossh -M 0 -N -R 18080 <keep> <user>@<server>` (install `autossh` with the package manager). To keep it running, a user unit `~/.config/systemd/user/home-proxy.service` with that `ExecStart`, `Restart=always`, then `systemctl --user enable --now home-proxy` and `loginctl enable-linger $USER`.
- Windows PowerShell: `while ($true) { ssh -N -R 18080 <keep> <user>@<server>; Start-Sleep 5 }`. Turn off sleep in Settings > System > Power. For autostart, save the loop as a `.ps1` and add a Task Scheduler task at sign-in running `powershell -WindowStyle Hidden -File <path>`.

## Check on the server

`curl -x socks5h://127.0.0.1:18080 https://api.ipify.org` prints the home IP while the tunnel runs.

## Failures

- `remote port forwarding failed for listen port 18080`: the port is taken (an old tunnel still holds it, wait or pick another port and use it in the address too) or the server's sshd has `AllowTcpForwarding no`.
- The connection drops when the computer sleeps or changes networks; `autossh` or the PowerShell loop reconnects.
- A tunnel from a computer behind the same blocked network gains nothing: the exit IP must differ from the server's.

## Proxy on the person's computer instead

When the computer cannot SSH to the server, the person runs `geckit proxy serve` there (`& "$HOME\.geckit\bin\geckit.cmd" proxy serve` on Windows). It prints `http://<public IP>:8899`, the username and the password to enter on the server's GeckIt, and the LAN address to forward TCP port 8899 to on the router. The proxy refuses loopback and private addresses. A home IP that changes breaks the address; the person then enters the new one.
